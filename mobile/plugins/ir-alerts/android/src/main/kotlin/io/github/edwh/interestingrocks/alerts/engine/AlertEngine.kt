package io.github.edwh.interestingrocks.alerts.engine

/** What the engine is given: the three things it reads, the settings, and the told-places state (empty when absent). */
class EngineParts(
    val index: PointIndex,
    val directory: PlaceDirectory,
    val marks: MarksView,
    val settings: AlertSettings,
    val state: PersistedEngineState? = null,
)

/** What the person did to an alert. Visited is a mark change made by the platform or the page, not by the engine. */
enum class ActionType { NOT_NOW, VISITED }

/**
 * The deciding logic of nearby alerts (alerts.md 4.4): pure rules over explicit state, the Kotlin twin of
 * core/src/alerts/engine.ts. It reads places through [PointIndex] and [PlaceDirectory], never the clock (every time
 * comes in with the fix), and persists nothing: it returns state operations, applies them to its own copy at once, and
 * the caller stores the same operations. Plain Kotlin with no android imports. Not thread safe: one thread at a time.
 */
class AlertEngine(parts: EngineParts) {
    private lateinit var index: PointIndex
    private lateinit var directory: PlaceDirectory
    private lateinit var marks: MarksView
    private lateinit var settings: AlertSettings
    private var state: EngineState = StateOps.emptyState()
    private var layerByIdx: Map<Int, LayerInfo> = emptyMap()
    private var alertLayers: Set<Int> = emptySet()

    private class Pos(val lat: Double, val lon: Double, val elapsedMs: Long)

    private class NearCache(val lat: Double, val lon: Double, val atElapsedMs: Long, val nearestM: Double?)

    private class Kept(
        override val place: AlertPlace,
        override val n: Int,
        override val tier: Int,
        override val curated: Boolean,
        val lat5: Int,
        val lon5: Int,
        val radiusM: Int,
    ) : Rankable

    // volatile state (alerts.md 4.3)
    private var last: Pos? = null
    private var jumpAnchor: Pos? = null
    private var speedSmooth: Double? = null

    // The driving latch (step 5b; trips.md 6.2, fourth version): on after 20 s of net travel over 11 m/s, confirmed; off once
    // the person is 80 m from where a walk could begin, or 5 minutes after the last travel over the gate (counted for at most
    // 15 minutes after the last travel over 11 m/s). Emptied on every start of watching ([clearDriving]).
    private var driving = false

    /** Where the window of fast travel is measured from. */
    private var travelFrom: Pos? = null

    /** The fix (position and time) at which fast travel was first seen and not yet confirmed. */
    private var fastSeen: Pos? = null

    /** When fast travel was last confirmed, or travel faster than the gate last seen while driving. */
    private var lastFastMs: Long? = null

    /** When travel above the latch speed was last confirmed: the hold starts again only drivingMaxHoldMs after it. */
    private var lastLatchMs: Long? = null

    /** Where the present walk could have begun: the last fix that was plainly not walking. */
    private var walkFrom: Pos? = null

    /** Steps running whose own speed is over drivingRideMps. */
    private var fastSteps = 0
    private var anchor: Pos? = null
    private val streak = HashMap<String, Int>()
    private var plan = PlanState()
    private var lastRequest: RequestPlan = Plan.requestFor(1, null, null)
    private var lastNearestM: Double? = null
    private var nearCache: NearCache? = null
    private val idCache = HashMap<Int, PlaceInfo?>()
    private var lastPruneMs: Long? = null

    init {
        install(parts.index, parts.directory, parts.marks, parts.settings, parts.state)
    }

    /**
     * New data, marks or settings: the caches are emptied and the layer indexes rebuilt. The told places are kept (state
     * keyed by place id survives a change of row numbers) unless new state is given.
     */
    fun reload(index: PointIndex, directory: PlaceDirectory, marks: MarksView, settings: AlertSettings, state: PersistedEngineState? = null) {
        install(index, directory, marks, settings, state)
    }

    /**
     * Watching starts afresh (Start exploring on Android): the driving state is emptied (trips.md 6.2, "Where it runs"). The
     * speed, the last position and the told places are kept. The TypeScript engine's `clearDriving` is the same.
     */
    fun clearDriving() {
        driving = false
        travelFrom = null
        fastSeen = null
        lastFastMs = null
        lastLatchMs = null
        walkFrom = null
        fastSteps = 0
    }

    /** The told places and the alert log as the engine holds them, as a copy. */
    fun persistedState(): PersistedEngineState = StateOps.toPersisted(state)

    /** The request the engine last asked for (level 1 until the first accepted position). */
    fun currentRequest(): RequestPlan = lastRequest

    /**
     * No position has come (alerts.md 4.7 rule 6): the platform calls this when exploring starts, which starts the clock, and
     * again at [silenceDueMs]. A balanced request may give nothing at all (no Wi-Fi, no signal, or the phone's location
     * accuracy switched off), and the plan only moves on positions, so without this a walker could reach a place with no
     * precise position ever asked for. Returns the request now in force. The TypeScript engine's `onSilence` is the same.
     */
    /**
     * Exploring starts (again): the plan goes back to its first level, level 1, and the silence clock starts now (alerts.md
     * 4.7). The engine outlives a stop and a start, so without this a new start would carry the old level and the old clock.
     * Returns the first request.
     */
    fun startPlan(elapsedMs: Long): RequestPlan {
        plan = PlanState()
        plan.quietSinceMs = elapsedMs
        lastRequest = Plan.requestFor(1, null, null)
        return lastRequest
    }

    fun onSilence(elapsedMs: Long): RequestPlan {
        // the hold can end on a still phone that gets no position (trips.md 6.2); nothing is decided now
        holdCheck(elapsedMs)
        lastRequest = Plan.silence(plan, elapsedMs, lastRequest)
        return lastRequest
    }

    /** The elapsed time at which [onSilence] should next be called, or null when only a position can change the plan. */
    fun silenceDueMs(): Long? = Plan.silenceDue(plan, lastRequest)

    private fun install(index: PointIndex, directory: PlaceDirectory, marks: MarksView, settings: AlertSettings, newState: PersistedEngineState?) {
        this.index = index
        this.directory = directory
        this.marks = marks
        this.settings = settings
        if (newState != null) state = StateOps.fromPersisted(newState)
        val layers = directory.layers()
        layerByIdx = layers.associateBy { it.idx }
        alertLayers = Rules.alertLayerIndexes(settings, layers)
        nearCache = null
        idCache.clear()
    }

    private fun none(reason: NoneReason): Decision = Decision(Status.NONE, reason, null, emptyList(), lastRequest, lastNearestM)

    /**
     * A fix too coarse to decide on (over the 60 m gate) still moves the request plan, or a walker who gets only coarse
     * balanced fixes is never asked for a precise one (review 2, AN-02). The plan is worked out from the nearest place less
     * the fix's accuracy, the nearest it can be. Nothing else changes: not the last position, the speed, the stationary
     * anchor, the streaks or the nearest reported; the fix is never stationary. Unknown accuracy, and a fix no later than
     * the last accepted one, move nothing. A coarse fix that asks for high accuracy asks for a bounded burst of it, not for
     * level 0 for good (alerts.md 4.7 rule 7, [Plan.coarse]; review 3 FA-01). The TypeScript engine's `coarse` is the same rule.
     */
    private fun coarse(f: Fix): Decision {
        val acc = f.accuracyM
        val prev = last
        if (acc == null || !acc.isFinite() || acc < 0 || (prev != null && f.elapsedMs <= prev.elapsedMs)) return none(NoneReason.ACCURACY)
        val centre = nearest(f)
        val nearestM = if (centre == null) null else maxOf(0.0, centre - acc)
        val input = PlanInput(nearestM, speedSmooth, false, streak.isNotEmpty(), f.elapsedMs)
        lastRequest = Plan.coarse(plan, input, CoarseSpot(f.lat, f.lon, acc), lastRequest)
        return none(NoneReason.ACCURACY)
    }

    private fun emit(ops: MutableList<StateOp>, op: StateOp) {
        StateOps.applyOp(state, op)
        ops.add(op)
    }

    private fun infoOf(n: Int): PlaceInfo? {
        if (idCache.containsKey(n)) return idCache[n]
        if (idCache.size >= ID_CACHE_MAX) idCache.clear()
        val info = directory.place(n)
        idCache[n] = info
        return info
    }

    private fun ctx() = EligibilityContext(settings, alertLayers, marks)

    /** The nearest cheap-eligible place in the wide box, from a cache or a search (alerts.md 4.7 rule 5). */
    private fun nearest(f: Fix): Double? {
        val c = nearCache
        if (c != null) {
            val moved = Geo.distM(c.lat, c.lon, f.lat, f.lon)
            if (moved < Policy.planCacheMoveM && f.elapsedMs - c.atElapsedMs <= Policy.planCacheAgeMs) {
                return if (c.nearestM == null) null else maxOf(0.0, c.nearestM - moved)
            }
        }
        var best: Double? = null
        val b = Geo.boxFor(f.lat, f.lon, Policy.planWideBoxM)
        val ctx = ctx()
        index.forEachInBox(b.la0, b.la1, b.lo0, b.lo1) { n, lat5, lon5, layer, tier, access, _ ->
            if (Rules.eligible(n, layer, tier, access, ctx)) {
                val d = Geo.distM(f.lat, f.lon, lat5 / 1e5, lon5 / 1e5)
                val cur = best
                if (cur == null || d < cur) best = d
            }
        }
        nearCache = NearCache(f.lat, f.lon, f.elapsedMs, best)
        return best
    }

    /**
     * Step 10's condition for the present state (trips.md 6.2, the status line of S-16): fast travel not allowed, and the
     * smoothed speed over the gate or the driving latch on. Unlike the last decision's reason, a coarse, stale or jumped fix
     * in the middle of a drive leaves it as it was. Read on the engine thread, as every other part of the engine is.
     */
    val quietForSpeed: Boolean
        get() {
            val sp = speedSmooth
            return !settings.includeVehicles && ((sp != null && sp > Policy.speedGateMps) || driving)
        }

    /** The cheap-eligible places within `radiusM` of a position: how many, and the nearest by name (for the status text). */
    fun watching(lat: Double, lon: Double, radiusM: Double): Watched {
        val b = Geo.boxFor(lat, lon, radiusM)
        val ctx = ctx()
        var count = 0
        var bestN = 0
        var bestD: Double? = null
        index.forEachInBox(b.la0, b.la1, b.lo0, b.lo1) { n, lat5, lon5, layer, tier, access, _ ->
            if (Rules.eligible(n, layer, tier, access, ctx)) {
                val d = Geo.distM(lat, lon, lat5 / 1e5, lon5 / 1e5)
                if (d <= radiusM) {
                    count++
                    val best = bestD
                    if (best == null || d < best) {
                        bestD = d
                        bestN = n
                    }
                }
            }
        }
        val d = bestD ?: return Watched(count, null)
        val nearest = directory.place(bestN)?.let {
            Nearest(it.id, it.name, Geo.roundHalfUp(d).toInt(), Geo.roundHalfUp(Geo.bearingDeg(lat, lon, it.lat5 / 1e5, it.lon5 / 1e5)).toInt() % 360)
        }
        return Watched(count, nearest)
    }

    /** What to do after the person taps an action on an alert. Visited is a mark change made by the platform. */
    fun onAction(type: ActionType, placeIds: Collection<String>, wallMs: Long): List<StateOp> {
        if (type != ActionType.NOT_NOW) return emptyList()
        val ops = ArrayList<StateOp>()
        for (id in placeIds) {
            val e = state.fired[id] ?: continue
            emit(ops, StateOp.Rearm(id, minOf(e.rearmMs, wallMs + Policy.snoozeMs)))
        }
        return ops
    }

    /** Forgets expired entries, at most once in ten minutes of elapsed time (alerts.md 4.4 notes). */
    private fun pruneFired(f: Fix, ops: MutableList<StateOp>) {
        val lp = lastPruneMs
        if (lp != null && f.elapsedMs - lp < Policy.pruneEveryMs) return
        lastPruneMs = f.elapsedMs
        for (id in state.fired.keys.sorted()) {
            val e = state.fired[id]
            if (e != null && e.left && f.wallMs >= e.rearmMs) emit(ops, StateOp.Forget(id))
        }
        if (state.fired.size > Policy.maxFiredEntries) {
            val left = state.fired.values.filter { it.left }.sortedWith(compareBy<FiredEntry> { it.firedMs }.thenBy { it.placeId })
            var over = state.fired.size - Policy.maxFiredEntries
            for (e in left) {
                if (over <= 0) break
                emit(ops, StateOp.Forget(e.placeId))
                over--
            }
        }
    }

    /**
     * Step 5b, the driving latch (trips.md 6.2, fourth version), line for line; core/src/alerts/engine.ts has the same lines.
     * [dt] and [d] are step 4's ([dt] null on the first fix and after an accepted jump); the smoothed speed is step 5's, already
     * worked out for [f].
     */
    private fun drivingStep(f: Fix, dt: Long?, d: Double) {
        val p = Policy
        val here = Pos(f.lat, f.lon, f.elapsedMs)
        val from = travelFrom
        if (dt == null) {
            // no step to judge: the first fix, or an accepted jump (which leaves `driving` as it was)
            travelFrom = here
            fastSeen = null
            walkFrom = null
            fastSteps = 0
        } else if (from == null) {
            // the first step after the measures were emptied: measure from here
            travelFrom = here
        } else {
            // fast travel: the net speed from travelFrom, once that is at least drivingWindowMs old
            val age = f.elapsedMs - from.elapsedMs
            if (age >= p.drivingWindowMs) {
                val vNet = Geo.distM(from.lat, from.lon, f.lat, f.lon) * 1000 / age.toDouble()
                // a fix on which the phone states a walking pace never counts towards driving: the person is on foot now
                val speed = f.speedMps
                val walkingNow = speed != null && speed <= p.drivingWalkMps
                // still travelling faster than the gate: the hold starts again, for at most drivingMaxHoldMs after the last
                // travel above the latch speed
                val lastLatch = lastLatchMs
                if (driving && vNet > p.speedGateMps && !walkingNow && lastLatch != null && f.elapsedMs - lastLatch < p.drivingMaxHoldMs) {
                    lastFastMs = f.elapsedMs
                }
                if (vNet > p.drivingLatchMps && !walkingNow) {
                    val seen = fastSeen
                    val stated = speed != null && speed > p.drivingLatchMps
                    val again = seen != null && f.elapsedMs - seen.elapsedMs >= p.drivingWindowMs
                    if (stated || (again && seen != null && Geo.distM(seen.lat, seen.lon, f.lat, f.lon) * 1000 / (f.elapsedMs - seen.elapsedMs).toDouble() > p.drivingLatchMps)) {
                        driving = true
                        lastFastMs = f.elapsedMs
                        lastLatchMs = f.elapsedMs
                        travelFrom = here
                        fastSeen = null
                        walkFrom = null
                        fastSteps = 0
                    } else if (again) {
                        // the travel did not go on: a gap, or a position that strayed
                        travelFrom = here
                        fastSeen = null
                    } else if (seen == null) {
                        fastSeen = here // travelFrom stays: the second look is from both places
                    }
                } else {
                    travelFrom = here
                    fastSeen = null
                }
            }
        }
        // on foot again: only while driving, and only when there is a step to judge
        if (dt != null && driving) {
            val speed = f.speedMps
            // nothing says how this ground was covered: no stated speed, after a gap longer than the speed reset
            val gapUnknown = speed == null && dt > p.speedResetGapMs
            // the step's own speed: the stated one, else worked out over a step neither too short nor too long, else unknown
            val vOwn: Double? = speed ?: if (dt >= p.drivingStepMinMs && dt <= p.speedResetGapMs) d * 1000 / dt.toDouble() else null
            if (vOwn != null) fastSteps = if (vOwn > p.drivingRideMps) fastSteps + 1 else 0
            val smooth = speedSmooth
            var notWalking = fastSteps >= 2 || (smooth != null && smooth > p.speedGateMps)
            var wAge = 0L
            var wDist = 0.0
            val start = walkFrom
            if (start != null && !notWalking) {
                wAge = f.elapsedMs - start.elapsedMs
                wDist = Geo.distM(start.lat, start.lon, f.lat, f.lon)
                if (wAge >= p.drivingWindowMs && wDist * 1000 / wAge.toDouble() > p.drivingRideMps) notWalking = true
            }
            if (notWalking || start == null) {
                walkFrom = here // a walk can only begin here
            } else if (!gapUnknown && !(vOwn != null && vOwn > p.drivingRideMps) && wAge >= p.drivingWindowMs && wDist >= p.drivingWalkM) {
                // walked: 80 m from where the walk began, at a walker's pace, at a fix neither fast itself nor of unknown speed
                driving = false
            }
            holdCheck(f.elapsedMs)
            if (!driving) {
                walkFrom = null
                fastSteps = 0
            }
        }
    }

    /** The five minutes after the last travel faster than the gate end driving, unless fast travel waits to be confirmed. */
    private fun holdCheck(elapsedMs: Long) {
        val lastFast = lastFastMs
        if (driving && fastSeen == null && lastFast != null && elapsedMs - lastFast >= Policy.drivingHoldMs) {
            driving = false
            walkFrom = null
            fastSteps = 0
        }
    }

    fun onFix(f: Fix): Decision {
        val p = Policy
        // 1. validity
        if (!f.lat.isFinite() || !f.lon.isFinite() || f.lat < -90 || f.lat > 90 || f.lon < -180 || f.lon > 180 || (f.lat == 0.0 && f.lon == 0.0)) {
            return none(NoneReason.INVALID)
        }
        // 2. accuracy: too coarse to decide on, but it may still move the request plan
        val acc = f.accuracyM
        if (acc == null || !(acc <= p.fixMaxAccuracyM)) return coarse(f)
        // 3. stale
        val prev = last
        if (prev != null && f.elapsedMs <= prev.elapsedMs) return none(NoneReason.STALE)
        // 4. the jump gate
        var dt: Long? = null
        var d = 0.0
        var baseline = false
        if (prev != null) {
            dt = f.elapsedMs - prev.elapsedMs
            d = Geo.distM(prev.lat, prev.lon, f.lat, f.lon)
            if (dt > 0 && dt <= p.jumpWindowMs && (d / dt.toDouble()) * 1000 > p.jumpSpeedMps) {
                val a = jumpAnchor
                if (a != null && Geo.distM(a.lat, a.lon, f.lat, f.lon) <= p.jumpAgreeM && f.elapsedMs - a.elapsedMs <= p.jumpAgreeWindowMs) {
                    baseline = true
                    speedSmooth = null
                    streak.clear()
                    jumpAnchor = null
                    dt = null
                } else {
                    jumpAnchor = Pos(f.lat, f.lon, f.elapsedMs)
                    return none(NoneReason.JUMP)
                }
            } else {
                jumpAnchor = null
            }
        }
        // 5. speed
        var vInst: Double? = f.speedMps
        if (vInst == null && dt != null && dt >= 1000 && dt <= p.speedResetGapMs) vInst = (d / dt.toDouble()) * 1000
        if (dt != null && dt > p.speedResetGapMs) {
            speedSmooth = vInst
        } else if (vInst != null) {
            val s = speedSmooth
            speedSmooth = if (s == null) vInst else p.speedSmoothAlpha * vInst + (1 - p.speedSmoothAlpha) * s
        }
        // 5b. the driving latch (trips.md 6.2): runs whatever includeVehicles says
        drivingStep(f, dt, d)
        // 6. the gap to the last position, then this one becomes the last
        val gapOk = !baseline && prev != null && f.elapsedMs - prev.elapsedMs <= p.confirmGapMs
        last = Pos(f.lat, f.lon, f.elapsedMs)
        // 7. stationary
        var anc = anchor
        if (anc == null || Geo.distM(anc.lat, anc.lon, f.lat, f.lon) >= p.stationaryMoveM) {
            // the phone moved 50 m (not merely a first position): the silence rule's waits start again (4.7 rule 6), and the
            // next coarse call for high accuracy is a new one (rule 7)
            if (anc != null) {
                plan.bursts = 0
                plan.coarseAnchor = null
            }
            anc = Pos(f.lat, f.lon, f.elapsedMs)
            anchor = anc
        }
        val stationary = f.elapsedMs - anc.elapsedMs >= p.stationaryAfterMs
        // 8. leaving: a told place the person has gone twice its radius away from
        val ops = ArrayList<StateOp>()
        for (e in state.fired.values.sortedBy { it.placeId }) {
            if (e.left) continue
            val dd = Geo.distM(f.lat, f.lon, e.lat5 / 1e5, e.lon5 / 1e5)
            if (dd > p.leaveFactor * e.radiusM) emit(ops, StateOp.Left(e.placeId))
        }
        pruneFired(f, ops)
        // 9. the request plan, always
        val nearestM = nearest(f)
        lastNearestM = nearestM
        val request = Plan.next(plan, PlanInput(nearestM, speedSmooth, stationary, streak.isNotEmpty(), f.elapsedMs))
        lastRequest = request
        fun answer(reason: NoneReason) = Decision(Status.NONE, reason, null, ops, request, nearestM)
        // 10. the speed gate and the driving latch: quiet, and nothing is marked told, so a place passed can be told later on foot
        if (quietForSpeed) {
            streak.clear()
            return answer(NoneReason.SPEED)
        }
        // 11. candidates
        val kept = ArrayList<Kept>()
        val b = Geo.boxFor(f.lat, f.lon, p.decisionBoxM)
        val ctx = ctx()
        index.forEachInBox(b.la0, b.la1, b.lo0, b.lo1) { n, lat5, lon5, layerIdx, tier, access, approx ->
            if (!Rules.eligible(n, layerIdx, tier, access, ctx)) return@forEachInBox
            val layer = layerByIdx[layerIdx] ?: return@forEachInBox
            val radiusM = Rules.radiusFor(layer.key, settings.nearness, approx)
            val dd = Geo.distM(f.lat, f.lon, lat5 / 1e5, lon5 / 1e5)
            if (dd > radiusM) return@forEachInBox
            val info = infoOf(n) ?: return@forEachInBox
            val entry = state.fired[info.id]
            if (entry != null) {
                val wall = maxOf(f.wallMs, entry.firedMs)
                if (wall < entry.rearmMs || !entry.left) return@forEachInBox
            }
            val bearing = Geo.bearingDeg(f.lat, f.lon, lat5 / 1e5, lon5 / 1e5)
            val place = AlertPlace(
                placeId = info.id,
                name = info.name,
                layerKey = layer.key,
                layerName = layer.name,
                kind = info.kind,
                distanceM = Geo.roundHalfUp(dd).toInt(),
                bearingDeg = (Geo.roundHalfUp(bearing) % 360).toInt(),
                lat5 = lat5,
                lon5 = lon5,
                wanted = marks.has(MarkKind.WANTED, n),
                approx = approx,
            )
            kept.add(Kept(place, n, tier, layer.curated, lat5, lon5, radiusM))
        }
        // 12. streaks
        val keptIds = HashSet<String>()
        for (k in kept) keptIds.add(k.place.placeId)
        streak.keys.retainAll(keptIds)
        for (k in kept) {
            val id = k.place.placeId
            val old = streak[id]
            streak[id] = if (gapOk && old != null) old + 1 else 1
        }
        // 13. due
        if (kept.isEmpty()) return answer(NoneReason.IDLE)
        val trusted = acc <= p.fixTrustedAccuracyM
        val due = kept.any { trusted || (streak[it.place.placeId] ?: 0) >= p.confirmFixes }
        if (!due) return answer(NoneReason.PENDING)
        // 14. gates: the places stay pending and nothing is marked told
        if (Rules.isQuiet(f.wallMs, f.utcOffsetMin, settings.quietHours)) return answer(NoneReason.QUIET)
        // an entry from the future means the clock went back: it blocks nothing
        val log = state.alertLog.filter { it <= f.wallMs }
        val lastAlertMs = log.maxOrNull()
        if (lastAlertMs != null && f.wallMs - lastAlertMs < p.minGapMs) return answer(NoneReason.RATE_GAP)
        if (log.count { f.wallMs - it < p.hourMs } >= p.maxAlertsPerHour) return answer(NoneReason.RATE_HOUR)
        // 15. fire: every place inside a radius joins the alert
        val ranked = Rules.rankPlaces(kept)
        for (k in ranked) {
            emit(ops, StateOp.Fire(k.place.placeId, f.wallMs, f.wallMs + p.coolDownMs, k.lat5, k.lon5, k.radiusM))
            streak.remove(k.place.placeId)
        }
        emit(ops, StateOp.Log(f.wallMs))
        emit(ops, StateOp.PruneLog(f.wallMs - p.hourMs))
        val lead = ranked[0]
        val photo = if (ranked.size == 1 && settings.pictures) directory.photo(lead.n) else null
        val alert = Texts.buildAlertModel(ranked.map { it.place }, settings.units, photo, settings.pictures)
        return Decision(Status.ALERT, null, alert, ops, request, nearestM)
    }

    companion object {
        private const val ID_CACHE_MAX = 512
    }
}
