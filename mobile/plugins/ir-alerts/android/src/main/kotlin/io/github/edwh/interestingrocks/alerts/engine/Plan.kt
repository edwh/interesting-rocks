package io.github.edwh.interestingrocks.alerts.engine

/** How the plan has moved: the current level, and since when a slower level has been wanted (alerts.md 4.7). */
class PlanState(
    /** 0 to 3 as the table of section 4.7; 4 is the stationary row. Exploring starts at level 1. */
    var level: Int = 1,
    /** Elapsed ms since a slower level than the current one has been wanted continuously; null when it is not wanted. */
    var slowerSinceMs: Long? = null,
) {
    /**
     * The silence rule (alerts.md 4.7 rule 6): elapsed ms of the last position that moved the plan, or of the first silence
     * call when none has come yet; null until either.
     */
    var quietSinceMs: Long? = null

    /** When high accuracy was asked for because no position came; null when that is not under way. */
    var burstAtMs: Long? = null

    /** The level and request that were in force before it, to go back to if it finds nothing. */
    var burstFromLevel: Int = 1
    var burstFromRequest: RequestPlan? = null

    /** Times of high accuracy in a row since a position showed the phone 50 m from where it stood. */
    var bursts: Int = 0

    /** What the last position gave the plan, so that a slower level wanted for 60 s is taken with no further position. */
    var lastInput: PlanInput? = null

    /**
     * The last position too coarse to decide on that asked for high accuracy (rule 7); null when none has since exploring
     * started or since a precise position showed the phone moved 50 m.
     */
    var coarseAnchor: CoarseSpot? = null
}

/** Where a position too coarse to decide on put the phone, and how sure it was. */
class CoarseSpot(val lat: Double, val lon: Double, val accM: Double)

class PlanInput(
    val nearestM: Double?,
    val speedSmooth: Double?,
    val stationary: Boolean,
    val inside: Boolean,
    val elapsedMs: Long,
)

/** The request plan (alerts.md 4.7): how often the phone is asked for a position, from how far the nearest place is. */
object Plan {
    const val LEVEL_STATIONARY = 4

    /** The level the situation asks for: the stationary row first, then the rows by the nearest place. */
    fun wantedLevel(nearestM: Double?, inside: Boolean, stationary: Boolean): Int {
        if (stationary && !inside) return LEVEL_STATIONARY
        if (inside) return 0
        if (nearestM == null) return 3
        for (row in Policy.planLevels) {
            if (row.level < 3 && row.belowM != null && nearestM < row.belowM) return row.level
        }
        return 3
    }

    /** The request for a level. Levels 1 to 3 are capped so a walker cannot cross the gap between two positions. */
    fun requestFor(level: Int, nearestM: Double?, speedSmooth: Double?): RequestPlan {
        val row = Policy.planLevels.firstOrNull { it.level == level } ?: throw IllegalArgumentException("no plan row for level $level")
        var intervalMs = row.intervalMs
        var maxDelayMs = row.maxDelayMs
        if (level in 1..3 && nearestM != null) {
            val gapM = maxOf(0.0, nearestM - Policy.planGapTriggerM)
            val vWorst = if (speedSmooth != null && speedSmooth > Policy.planFastAboveMps) Policy.planWorstFastMps else Policy.planWorstWalkMps
            val capped = Geo.roundHalfUp(((gapM / vWorst) * 1000) / 2)
            intervalMs = minOf(maxOf(capped, Policy.planMinIntervalMs), row.intervalMs)
            maxDelayMs = if (row.maxDelayMs == 0L) 0 else minOf(row.maxDelayMs, 2 * intervalMs)
        }
        return RequestPlan(row.priority, intervalMs, row.minDistM, maxDelayMs, level)
    }

    /** Moves the plan state on by one position and returns the request. Faster is at once; slower waits 60 s. */
    fun next(state: PlanState, input: PlanInput): RequestPlan {
        // A position: the silence is over, and so is any high accuracy asked for because of it (from level 0 the ordinary
        // rules below step down).
        state.quietSinceMs = input.elapsedMs
        state.burstAtMs = null
        state.burstFromRequest = null
        state.lastInput = input
        val wanted = wantedLevel(input.nearestM, input.inside, input.stationary)
        if (wanted <= state.level) {
            state.level = wanted
            state.slowerSinceMs = null
        } else {
            val since = state.slowerSinceMs ?: input.elapsedMs.also { state.slowerSinceMs = it }
            if (input.elapsedMs - since >= Policy.planSlowerHoldMs) {
                state.level = wanted
                state.slowerSinceMs = null
            }
        }
        return requestFor(state.level, input.nearestM, input.speedSmooth)
    }

    /**
     * How long a request may give no position before high accuracy is asked for: the request's interval plus its maximum
     * delay (by then a position is overdue), doubled for each time of high accuracy in a row that did not find the phone
     * moved, and never more than [Policy.planSilenceMaxWaitMs] unless the request's own figure is longer.
     */
    fun silenceWaitMs(current: RequestPlan, bursts: Int): Long {
        val base = current.intervalMs + current.maxDelayMs
        val cap = maxOf(base, Policy.planSilenceMaxWaitMs)
        var wait = base
        var i = 0
        while (i < bursts && wait < cap) {
            wait *= 2
            i++
        }
        return minOf(wait, cap)
    }

    /** The elapsed time at which [silence] may next change something, or null when nothing has started the clock. */
    fun silenceDue(state: PlanState, current: RequestPlan): Long? {
        val quiet = state.quietSinceMs ?: return null
        state.burstAtMs?.let { return it + Policy.planSilenceBurstMs }
        val w = if (state.level != 0) quiet + silenceWaitMs(current, state.bursts) else quiet + Policy.planSilenceBurstMs
        val since = state.slowerSinceMs
        return if (since != null && state.lastInput != null) minOf(since + Policy.planSlowerHoldMs, w) else w
    }

    /**
     * A position too coarse to decide on (over the 60 m gate, with a known accuracy) for the plan (alerts.md 4.7 rule 7). One
     * that does not ask for level 0 is an ordinary position ([next]). One that does starts a burst of high accuracy, bounded as
     * the silence rule's are, when it is the first since exploring started or since a precise position showed the phone moved,
     * or when it lies farther from the last one that started a burst than their two accuracies together (the phone has moved
     * for sure, so the doubling starts again). Any other is not a position for the silence rule: it neither ends a burst nor
     * starts the clock again, and only does at its time what the silence rule had due by then. So a phone lying still
     * indoors gets high accuracy for at most [Policy.planSilenceBurstMs] at the silence rule's waits. A burst that finds nothing gives way to the stationary level.
     * Returns the request now in force. The TypeScript `coarsePlan` is the same rule.
     */
    fun coarse(state: PlanState, input: PlanInput, spot: CoarseSpot, current: RequestPlan): RequestPlan {
        if (wantedLevel(input.nearestM, input.inside, input.stationary) != 0) return next(state, input)
        val a = state.coarseAnchor
        if (a != null && Geo.distM(a.lat, a.lon, spot.lat, spot.lon) <= a.accM + spot.accM) {
            // Not a position for the silence rule, but a moment it can act at: what was due by now is done now, so a burst
            // ends on time while such positions come even when the platform's alarm is late (section 8.3).
            val due = silenceDue(state, current)
            return if (due != null && input.elapsedMs >= due) silence(state, input.elapsedMs, current) else current
        }
        if (a != null) state.bursts = 0
        state.coarseAnchor = spot
        state.quietSinceMs = input.elapsedMs
        state.lastInput = input
        state.burstFromLevel = LEVEL_STATIONARY
        state.burstFromRequest = requestFor(LEVEL_STATIONARY, null, null)
        state.burstAtMs = input.elapsedMs
        state.bursts += 1
        state.level = 0
        state.slowerSinceMs = null
        return requestFor(0, null, null)
    }

    /**
     * The silence rule (alerts.md 4.7 rule 6), run when no position has come: the first call starts the clock. A slower level
     * wanted for 60 s by the last position is taken. At a level that is not already high accuracy, no position for
     * [silenceWaitMs] asks for high accuracy, level 0, for at most [Policy.planSilenceBurstMs]; if that finds nothing, the
     * level and request from before come back and the clock starts again. Level 0 held by a position, with no position for
     * [Policy.planSilenceBurstMs], gives way to level 1 as a burst that found nothing would. A call later than the time named
     * (an alarm Android delivered late) acts at the time it is made. Returns the request now in force. The TypeScript
     * `silencePlan` is the same rule.
     */
    fun silence(state: PlanState, elapsedMs: Long, current: RequestPlan): RequestPlan {
        if (state.quietSinceMs == null) {
            state.quietSinceMs = elapsedMs
            return current
        }
        val burstAt = state.burstAtMs
        if (burstAt != null) {
            val back = state.burstFromRequest
            if (elapsedMs - burstAt < Policy.planSilenceBurstMs || back == null) return current
            state.level = state.burstFromLevel
            state.slowerSinceMs = null
            state.burstAtMs = null
            state.burstFromRequest = null
            state.quietSinceMs = elapsedMs
            return back
        }
        var request = current
        val input = state.lastInput
        val since = state.slowerSinceMs
        if (since != null && input != null && elapsedMs - since >= Policy.planSlowerHoldMs) {
            state.level = wantedLevel(input.nearestM, input.inside, input.stationary)
            state.slowerSinceMs = null
            request = requestFor(state.level, input.nearestM, input.speedSmooth)
        }
        val quiet = state.quietSinceMs ?: elapsedMs
        if (state.level == 0 && elapsedMs - quiet >= Policy.planSilenceBurstMs) {
            state.level = 1
            state.slowerSinceMs = null
            state.bursts += 1
            state.quietSinceMs = elapsedMs
            return requestFor(1, null, null)
        }
        if (state.level != 0 && elapsedMs - quiet >= silenceWaitMs(request, state.bursts)) {
            state.burstFromLevel = state.level
            state.burstFromRequest = request
            state.burstAtMs = elapsedMs
            state.bursts += 1
            state.level = 0
            state.slowerSinceMs = null
            request = requestFor(0, null, null)
        }
        return request
    }
}
