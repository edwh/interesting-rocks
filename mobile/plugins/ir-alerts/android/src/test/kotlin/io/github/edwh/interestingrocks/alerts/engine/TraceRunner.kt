package io.github.edwh.interestingrocks.alerts.engine

import java.nio.ByteBuffer
import java.time.OffsetDateTime

/**
 * Reads and runs the trace fixtures of core/fixtures/alerts (alerts.md 4.9 and the README beside them) through the
 * Kotlin engine. It is written from the format, not from the TypeScript runner, and has the same rules: an unknown key
 * anywhere is an error, an expectation compares only the fields it writes, a fix step with no expectation must give
 * no alert.
 */
object TraceRunner {
    private val TOP = setOf("format", "name", "about", "policyVersion", "startWall", "utcOffsetMin", "settings", "policy", "layers", "places", "marks", "state", "steps")
    private val LAYER = setOf("idx", "key", "name", "curated")
    private val PLACE = setOf("n", "id", "name", "kind", "layer", "tier", "access", "approx", "lat", "lon", "photo")
    private val PHOTO = setOf("src", "page", "licence", "artist")
    private val MARKS = setOf("visited", "wanted", "hidden")
    private val STATE = setOf("fired", "alertLog")
    private val FIRED = setOf("placeId", "firedMs", "rearmMs", "left", "lat5", "lon5", "radiusM")
    private val STEP = setOf("t", "note", "wall", "fix", "action", "marks", "settings", "skewMs", "reload", "silence", "expect")
    private val ONE_OF = listOf("fix", "action", "marks", "settings", "skewMs", "reload", "silence")
    private val FIX = setOf("lat", "lon", "acc", "speed", "utcOffsetMin")
    private val ACTION = setOf("type", "alert")
    private val MARK_CHANGE = setOf("add", "remove", "replace")
    private val RELOAD = setOf("places")
    private val EXPECT = setOf("alert", "reason", "request", "nearestM", "ops", "silenceDue")

    /** A silence step may expect only the request in force after it and when the next one is due. */
    private val EXPECT_SILENCE = setOf("request", "silenceDue")
    private val EXPECT_ALERT = setOf("kind", "placeIds", "total", "title", "text", "bigText", "lines", "more", "credit", "photoSrc")
    private val REQUEST = setOf("priority", "intervalMs", "minDistM", "maxDelayMs")
    private val OP = setOf("op", "placeId")
    private val SETTINGS = setOf(
        "layerKeys", "highlightsOnly", "onlyUnvisited", "nearness", "buzz", "quietHours", "includeVehicles", "units",
        "showNamesOnLockScreen", "pictures", "autoStopHours",
    )
    private val QUIET = setOf("enabled", "startMin", "endMin")

    /** The names in index.json, and the names of the files in traces/. */
    fun listed(): List<String> = Json.list(Json.obj(Fixtures.json("core/fixtures/alerts/index.json"))["traces"]).map { Json.str(it) }

    fun onDisk(): List<String> =
        (Fixtures.file("core/fixtures/alerts/traces").listFiles() ?: emptyArray()).map { it.name }.filter { it.endsWith(".json") }.map { it.removeSuffix(".json") }.sorted()

    fun load(name: String): Map<String, Any?> = Json.obj(Fixtures.json("core/fixtures/alerts/traces/$name.json"))

    private fun keys(o: Any?, allowed: Set<String>, path: String, problems: MutableList<String>) {
        if (o !is Map<*, *>) {
            problems.add("$path: not an object")
            return
        }
        for (k in o.keys) if (k !in allowed) problems.add("$path: unknown key \"$k\"")
    }

    /** Every problem in a trace: unknown keys, a step without exactly one action, a format other than 1. */
    fun validate(trace: Map<String, Any?>): List<String> {
        val p = ArrayList<String>()
        keys(trace, TOP, "trace", p)
        if (trace["format"] != 1.0) p.add("format ${trace["format"]} is not 1")
        for ((i, l) in (trace["layers"] as? List<*> ?: emptyList<Any?>()).withIndex()) keys(l, LAYER, "layers[$i]", p)
        fun places(list: Any?, path: String) {
            for ((i, pl) in (list as? List<*> ?: emptyList<Any?>()).withIndex()) {
                keys(pl, PLACE, "$path[$i]", p)
                val photo = (pl as? Map<*, *>)?.get("photo")
                if (photo != null) keys(photo, PHOTO, "$path[$i].photo", p)
            }
        }
        places(trace["places"], "places")
        trace["marks"]?.let { keys(it, MARKS, "marks", p) }
        trace["state"]?.let { st ->
            keys(st, STATE, "state", p)
            for ((i, e) in ((st as? Map<*, *>)?.get("fired") as? List<*> ?: emptyList<Any?>()).withIndex()) keys(e, FIRED, "state.fired[$i]", p)
        }
        trace["settings"]?.let { settingsKeys(it, "settings", p) }
        for ((i, s) in (trace["steps"] as? List<*> ?: emptyList<Any?>()).withIndex()) {
            val path = "steps[$i]"
            keys(s, STEP, path, p)
            val step = s as? Map<*, *> ?: continue
            val present = ONE_OF.filter { step[it] != null }
            if (present.size != 1) p.add("$path: needs exactly one of ${ONE_OF.joinToString()} (has ${present.joinToString().ifEmpty { "none" }})")
            if (step["t"] !is Double) p.add("$path: t is missing")
            step["fix"]?.let { keys(it, FIX, "$path.fix", p) }
            step["action"]?.let { keys(it, ACTION, "$path.action", p) }
            step["settings"]?.let { settingsKeys(it, "$path.settings", p) }
            step["marks"]?.let { m ->
                keys(m, MARK_CHANGE, "$path.marks", p)
                for (k in MARK_CHANGE) (m as? Map<*, *>)?.get(k)?.let { keys(it, MARKS, "$path.marks.$k", p) }
            }
            step["reload"]?.let { r ->
                keys(r, RELOAD, "$path.reload", p)
                places((r as? Map<*, *>)?.get("places"), "$path.reload.places")
            }
            if (step.containsKey("silence") && step["silence"] != true) p.add("$path: silence must be true")
            step["expect"]?.let { e ->
                keys(e, if (step.containsKey("silence")) EXPECT_SILENCE else EXPECT, "$path.expect", p)
                val em = e as? Map<*, *> ?: return@let
                em["alert"]?.let { keys(it, EXPECT_ALERT, "$path.expect.alert", p) }
                em["request"]?.let { keys(it, REQUEST, "$path.expect.request", p) }
                for ((j, o) in (em["ops"] as? List<*> ?: emptyList<Any?>()).withIndex()) keys(o, OP, "$path.expect.ops[$j]", p)
            }
        }
        return p
    }

    private fun settingsKeys(o: Any?, path: String, p: MutableList<String>) {
        keys(o, SETTINGS, path, p)
        ((o as? Map<*, *>)?.get("quietHours"))?.let { keys(it, QUIET, "$path.quietHours", p) }
    }

    /** A patch laid over settings (the whole `quietHours` object replaces the old one, missing fields kept). */
    fun patch(base: AlertSettings, patch: Map<String, Any?>): AlertSettings {
        var s = base
        for ((k, v) in patch) {
            s = when (k) {
                "layerKeys" -> s.copy(layerKeys = Json.list(v).map { Json.str(it) })
                "highlightsOnly" -> s.copy(highlightsOnly = v as Boolean)
                "onlyUnvisited" -> s.copy(onlyUnvisited = v as Boolean)
                "nearness" -> s.copy(nearness = Nearness.ofWire(Json.str(v)))
                "buzz" -> s.copy(buzz = BuzzStyle.ofWire(Json.str(v)))
                "quietHours" -> {
                    val q = Json.obj(v)
                    s.copy(
                        quietHours = QuietHours(
                            q["enabled"] as? Boolean ?: s.quietHours.enabled,
                            q["startMin"]?.let { Json.int(it) } ?: s.quietHours.startMin,
                            q["endMin"]?.let { Json.int(it) } ?: s.quietHours.endMin,
                        ),
                    )
                }
                "includeVehicles" -> s.copy(includeVehicles = v as Boolean)
                "units" -> s.copy(units = Units.ofWire(Json.str(v)))
                "showNamesOnLockScreen" -> s.copy(showNamesOnLockScreen = v as Boolean)
                "pictures" -> s.copy(pictures = v as Boolean)
                "autoStopHours" -> s.copy(autoStopHours = Json.int(v))
                else -> error("unknown setting $k")
            }
        }
        return s
    }

    // ---- the world of a trace ----

    class World(val index: PointIndex, val directory: PlaceDirectory)

    fun toLat5(deg: Double): Int = Geo.toLat5(deg)

    fun buildWorld(places: List<Any?>, layers: List<LayerInfo>): World {
        val recs = ArrayList<TestRecord>()
        val byN = HashMap<Int, Map<String, Any?>>()
        val byId = HashMap<String, Int>()
        for (raw in places) {
            val p = Json.obj(raw)
            val n = Json.int(p["n"])
            byN[n] = p
            byId[Json.str(p["id"])] = n
            recs.add(
                TestRecord(
                    n = n,
                    lat5 = toLat5(Json.num(p["lat"])),
                    lon5 = toLat5(Json.num(p["lon"])),
                    layer = Json.int(p["layer"]),
                    access = p["access"]?.let { Json.int(it) } ?: 0,
                    tier = p["tier"]?.let { Json.int(it) } ?: 1,
                    photo = p["photo"] != null,
                    approx = if (p["approx"] == null) null else if (p["approx"] as Boolean) 1 else 0,
                ),
            )
        }
        val file = PointsFile(ByteBuffer.wrap(TestPointsEncoder.encode(recs, layers.size)), dataVersion = "test")
        val directory = object : PlaceDirectory {
            override fun layers(): List<LayerInfo> = layers

            override fun place(n: Int): PlaceInfo? {
                val p = byN[n] ?: return null
                return PlaceInfo(
                    n, Json.str(p["id"]), (p["name"] as? String) ?: Json.str(p["id"]), p["kind"] as? String, Json.int(p["layer"]),
                    toLat5(Json.num(p["lat"])), toLat5(Json.num(p["lon"])),
                )
            }

            override fun nOfIds(ids: Collection<String>): Map<String, Int> {
                val out = LinkedHashMap<String, Int>()
                for (id in ids) byId[id]?.let { out[id] = it }
                return out
            }

            override fun photo(n: Int): PhotoInfo? {
                val ph = byN[n]?.get("photo") ?: return null
                val o = Json.obj(ph)
                return PhotoInfo(Json.str(o["src"]), Json.str(o["page"]), Json.str(o["licence"]), Json.str(o["artist"]))
            }
        }
        return World(file, directory)
    }

    private fun layersOf(trace: Map<String, Any?>): List<LayerInfo> =
        Json.list(trace["layers"]).map {
            val o = Json.obj(it)
            LayerInfo(Json.int(o["idx"]), Json.str(o["key"]), Json.str(o["name"]), o["curated"] as Boolean)
        }

    private fun wall(iso: String): Long = OffsetDateTime.parse(iso).toInstant().toEpochMilli()

    private fun normal(v: Any?): Any? = when (v) {
        null -> null
        is Number -> v.toDouble()
        is Map<*, *> -> v.entries.associate { (it.key as String) to normal(it.value) }
        is Iterable<*> -> v.map { normal(it) }
        else -> v
    }

    private fun same(a: Any?, b: Any?): Boolean = normal(a) == normal(b)

    /** Runs one trace and returns every way in which a decision differed from what the trace expects. */
    fun run(trace: Map<String, Any?>): List<String> {
        val failures = ArrayList<String>()
        val name = Json.str(trace["name"])
        if (Json.int(trace["policyVersion"]) != Policy.policyVersion) {
            return listOf("policyVersion ${trace["policyVersion"]} differs from ${Policy.policyVersion}: review and regenerate this trace")
        }
        if (trace["policy"] != null) return listOf("$name: a policy override in a trace is not supported by the Kotlin engine (its Policy is one object)")
        val layers = layersOf(trace)
        val traceOffset = Json.int(trace["utcOffsetMin"])
        var settings = patch(AlertSettings(), (trace["settings"] as? Map<String, Any?>) ?: emptyMap())
        var world = buildWorld(Json.list(trace["places"]), layers)
        val ids = mapOf("visited" to LinkedHashSet<String>(), "wanted" to LinkedHashSet(), "hidden" to LinkedHashSet())
        (trace["marks"] as? Map<*, *>)?.forEach { (k, v) -> ids.getValue(k as String).addAll(Json.list(v).map { Json.str(it) }) }
        val marks = Marks()
        fun syncMarks() {
            marks.set(MarkKind.VISITED, world.directory.nOfIds(ids.getValue("visited")).values)
            marks.set(MarkKind.WANTED, world.directory.nOfIds(ids.getValue("wanted")).values)
            marks.set(MarkKind.HIDDEN, world.directory.nOfIds(ids.getValue("hidden")).values)
        }
        syncMarks()
        val state = (trace["state"] as? Map<*, *>)?.let { st ->
            PersistedEngineState(
                Json.list(st["fired"]).map {
                    val e = Json.obj(it)
                    FiredEntry(Json.str(e["placeId"]), Json.long(e["firedMs"]), Json.long(e["rearmMs"]), e["left"] as Boolean, Json.int(e["lat5"]), Json.int(e["lon5"]), Json.int(e["radiusM"]))
                },
                Json.list(st["alertLog"]).map { Json.long(it) },
            )
        }
        val engine = AlertEngine(EngineParts(world.index, world.directory, marks, settings, state))
        val startWall = wall(Json.str(trace["startWall"]))
        var skew = 0L
        val told = ArrayList<List<String>>()

        for ((i, rawStep) in Json.list(trace["steps"]).withIndex()) {
            val step = Json.obj(rawStep)
            val t = Json.long(step["t"])
            val where = "$name step $i (t=$t)"
            val wallMs = (step["wall"] as? String)?.let { wall(it) } ?: (startWall + t + skew)
            when {
                step["skewMs"] != null -> skew += Json.long(step["skewMs"])
                step["settings"] != null -> {
                    settings = patch(settings, Json.obj(step["settings"]))
                    engine.reload(world.index, world.directory, marks, settings)
                }
                step["marks"] != null -> {
                    val m = Json.obj(step["marks"])
                    for (kind in listOf("visited", "wanted", "hidden")) {
                        (m["replace"] as? Map<*, *>)?.get(kind)?.let { ids.getValue(kind).clear(); ids.getValue(kind).addAll(Json.list(it).map { s -> Json.str(s) }) }
                        (m["add"] as? Map<*, *>)?.get(kind)?.let { ids.getValue(kind).addAll(Json.list(it).map { s -> Json.str(s) }) }
                        (m["remove"] as? Map<*, *>)?.get(kind)?.let { ids.getValue(kind).removeAll(Json.list(it).map { s -> Json.str(s) }.toSet()) }
                    }
                    syncMarks()
                    engine.reload(world.index, world.directory, marks, settings)
                }
                step["reload"] != null -> {
                    world = buildWorld(Json.list(Json.obj(step["reload"])["places"]), layers)
                    syncMarks()
                    engine.reload(world.index, world.directory, marks, settings)
                }
                step["action"] != null -> {
                    val a = Json.obj(step["action"])
                    val which = Json.int(a["alert"])
                    val ids2 = told.getOrNull(which)
                    if (ids2 == null) {
                        failures.add("$where: action refers to alert $which, which has not been shown")
                        continue
                    }
                    val type = if (Json.str(a["type"]) == "notNow") ActionType.NOT_NOW else if (Json.str(a["type"]) == "visited") ActionType.VISITED else error("action ${a["type"]}")
                    val ops = engine.onAction(type, ids2, wallMs)
                    (step["expect"] as? Map<*, *>)?.get("ops")?.let { want ->
                        if (!same(opsOf(ops), want)) failures.add("$where: ops ${opsOf(ops)} expected $want")
                    }
                }
                step["fix"] != null -> {
                    val fx = Json.obj(step["fix"])
                    val d = engine.onFix(
                        Fix(
                            wallMs = wallMs,
                            elapsedMs = t,
                            lat = (fx["lat"] as? Double) ?: Double.NaN,
                            lon = (fx["lon"] as? Double) ?: Double.NaN,
                            accuracyM = fx["acc"] as? Double,
                            speedMps = fx["speed"] as? Double,
                            utcOffsetMin = fx["utcOffsetMin"]?.let { Json.int(it) } ?: traceOffset,
                        ),
                    )
                    if (d.status == Status.ALERT) told.add(d.ops.filterIsInstance<StateOp.Fire>().map { it.placeId })
                    failures.addAll(compare(where, d, step["expect"] as? Map<String, Any?>))
                    failures.addAll(compareDue(where, engine, step["expect"] as? Map<*, *>))
                }
                step["silence"] != null -> {
                    // No position has come since the last one and the platform's timer has run out (alerts.md 4.7 rule 6).
                    val r = engine.onSilence(t)
                    val expect = step["expect"] as? Map<*, *>
                    (expect?.get("request") as? Map<*, *>)?.let { want ->
                        val have = mapOf("priority" to r.priority.wire, "intervalMs" to r.intervalMs, "minDistM" to r.minDistM, "maxDelayMs" to r.maxDelayMs)
                        for ((k, w) in want) if (!same(have[k], w)) failures.add("$where: request.$k is ${have[k]}, expected $w")
                    }
                    failures.addAll(compareDue(where, engine, expect))
                }
            }
        }
        return failures
    }

    /** `expect.silenceDue`: the elapsed time at which the engine wants its next silence step, or null for none. */
    private fun compareDue(where: String, engine: AlertEngine, expect: Map<*, *>?): List<String> {
        if (expect == null || !expect.containsKey("silenceDue")) return emptyList()
        val have = engine.silenceDueMs()
        return if (same(have, expect["silenceDue"])) emptyList() else listOf("$where: silenceDue is $have, expected ${expect["silenceDue"]}")
    }

    private fun opsOf(ops: List<StateOp>): List<Map<String, Any?>> =
        ops.map { o -> if (o.placeId != null) mapOf("op" to o.op, "placeId" to o.placeId) else mapOf("op" to o.op) }

    private fun describe(a: AlertModel?): String =
        if (a == null) "no alert" else "${a.kind.wire} [${a.places.joinToString { it.placeId }}] \"${a.title}\" / \"${a.text}\""

    private fun compare(where: String, d: Decision, expect: Map<String, Any?>?): List<String> {
        val out = ArrayList<String>()
        if (expect == null) {
            if (d.alert != null) out.add("$where: no expectation written, so no alert was expected, but got ${describe(d.alert)}")
            return out
        }
        if (expect.containsKey("alert")) {
            val want = expect["alert"] as Map<*, *>?
            val a = d.alert
            if (want == null) {
                if (a != null) out.add("$where: expected no alert, got ${describe(a)}")
            } else if (a == null) {
                out.add("$where: expected an alert, got none (reason ${d.reason?.wire})")
            } else {
                val have = mapOf(
                    "kind" to a.kind.wire,
                    "placeIds" to a.places.map { it.placeId },
                    "total" to a.total,
                    "title" to a.title,
                    "text" to a.text,
                    "bigText" to a.bigText,
                    "lines" to a.lines,
                    "more" to a.more,
                    "credit" to a.credit,
                    "photoSrc" to a.photo?.src,
                )
                for ((k, w) in want) if (!same(have[k], w)) out.add("$where: alert.$k is ${have[k]}, expected $w")
            }
        }
        if (expect.containsKey("reason") && d.reason?.wire != expect["reason"]) out.add("$where: reason is ${d.reason?.wire}, expected ${expect["reason"]}")
        (expect["request"] as? Map<*, *>)?.let { want ->
            val have = mapOf("priority" to d.request.priority.wire, "intervalMs" to d.request.intervalMs, "minDistM" to d.request.minDistM, "maxDelayMs" to d.request.maxDelayMs)
            for ((k, w) in want) if (!same(have[k], w)) out.add("$where: request.$k is ${have[k]}, expected $w")
        }
        if (expect.containsKey("nearestM")) {
            val have = d.nearestM?.let { Math.floor(it + 0.5).toLong() }
            if (!same(have, expect["nearestM"])) out.add("$where: nearestM is $have, expected ${expect["nearestM"]}")
        }
        expect["ops"]?.let { want -> if (!same(opsOf(d.ops), want)) out.add("$where: ops are ${opsOf(d.ops)}, expected $want") }
        return out
    }
}
