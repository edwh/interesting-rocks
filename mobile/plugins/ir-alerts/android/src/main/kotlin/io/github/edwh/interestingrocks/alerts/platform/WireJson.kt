package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.FiredEntry
import io.github.edwh.interestingrocks.alerts.engine.Nearest
import io.github.edwh.interestingrocks.alerts.engine.PersistedEngineState
import io.github.edwh.interestingrocks.alerts.engine.StateOp
import org.json.JSONArray
import org.json.JSONObject

/** An argument the page sent that the plugin refuses (`BAD_ARGUMENT`). */
class BadArgument(message: String) : Exception(message)

/**
 * The plugin's wire format (alerts.md 2.2): the JSON the page receives, and the strict readers of what it sends. Names and
 * shapes are those of core's `AlertStatus`, `NotificationTap`, `AlertOutboxRow`, `AlertModel`, `StateOp` and
 * `PersistedEngineState`. A missing value is JSON null (`JSONObject.NULL`), never an absent key, because `put(key, null)` removes the key.
 */
object WireJson {
    private val NULL = JSONObject.NULL

    private fun orNull(v: Any?): Any = v ?: NULL

    fun status(s: ExploreStatus): JSONObject =
        JSONObject()
            .put("state", s.state.wire)
            .put("pausedReason", orNull(s.pausedReason?.wire))
            .put("startedAtMs", orNull(s.startedAtMs))
            .put("lastFixAtMs", orNull(s.lastFixAtMs))
            .put("lastAlertAtMs", orNull(s.lastAlertAtMs))
            .put("watching", s.watching?.let { JSONObject().put("places", it.places).put("withinM", it.withinM).put("nearest", nearest(it.nearest)) } ?: NULL)
            .put("warnings", JSONArray(s.warnings.map { it.wire }))
            .put("lastExit", s.lastExit?.let { JSONObject().put("atMs", it.atMs).put("reason", it.reason.wire) } ?: NULL)
            .put("dataVersion", orNull(s.dataVersion))
            .put("engineVersion", s.engineVersion)
            .put("quietForSpeed", s.quietForSpeed)

    private fun nearest(n: Nearest?): Any =
        n?.let { JSONObject().put("id", it.id).put("name", it.name).put("distanceM", it.distanceM).put("bearingDeg", it.bearingDeg) } ?: NULL

    fun permissions(p: PermissionState): JSONObject {
        val channels = JSONObject()
        for (k in ChannelKey.values()) channels.put(k.name.lowercase(), (p.channels[k] ?: ChannelHealth.MISSING).name.lowercase())
        return JSONObject()
            .put("notifications", p.notifications.wire)
            .put("location", p.location.wire)
            .put("locationServices", p.locationServices)
            .put("channels", channels)
    }

    fun tap(t: TapInfo): JSONObject =
        JSONObject()
            .put("tapId", t.tapId)
            .put("kind", t.kind.wire)
            .put("placeIds", JSONArray(t.placeIds))
            .put("navigate", t.navigate)
            .put("problem", orNull(t.problem))

    fun outboxRow(r: OutboxEntry): JSONObject =
        JSONObject()
            .put("id", r.id)
            .put("seq", r.seq)
            .put("action", "visited")
            .put("placeId", r.placeId)
            .put("atMs", r.atMs)
            .put("alertId", r.alertId)
            .put(
                "snapshot",
                r.snapshot?.let { JSONObject().put("name", it.name).put("layerKey", it.layerKey).put("lat5", it.lat5).put("lon5", it.lon5) } ?: NULL,
            )
            .put("account", r.account ?: NULL)

    private fun place(p: AlertPlace): JSONObject =
        JSONObject()
            .put("placeId", p.placeId)
            .put("name", p.name)
            .put("layerKey", p.layerKey)
            .put("layerName", p.layerName)
            .put("kind", orNull(p.kind))
            .put("distanceM", p.distanceM)
            .put("bearingDeg", p.bearingDeg)
            .put("lat5", p.lat5)
            .put("lon5", p.lon5)
            .put("wanted", p.wanted)
            .put("approx", p.approx)

    fun model(m: AlertModel): JSONObject =
        JSONObject()
            .put("kind", m.kind.wire)
            .put("places", JSONArray().also { a -> m.places.forEach { a.put(place(it)) } })
            .put("total", m.total)
            .put("title", m.title)
            .put("text", m.text)
            .put("bigText", orNull(m.bigText))
            .put("lines", JSONArray(m.lines))
            .put("more", orNull(m.more))
            .put("photo", m.photo?.let { JSONObject().put("src", it.src).put("page", it.page).put("licence", it.licence).put("artist", it.artist) } ?: NULL)
            .put("credit", orNull(m.credit))

    fun alertShown(alertId: String, m: AlertModel): JSONObject = JSONObject().put("alertId", alertId).put("model", model(m))

    private fun fired(e: FiredEntry): JSONObject =
        JSONObject()
            .put("placeId", e.placeId)
            .put("firedMs", e.firedMs)
            .put("rearmMs", e.rearmMs)
            .put("left", e.left)
            .put("lat5", e.lat5)
            .put("lon5", e.lon5)
            .put("radiusM", e.radiusM)

    fun engineState(p: PersistedEngineState): JSONObject =
        JSONObject()
            .put("fired", JSONArray().also { a -> p.fired.forEach { a.put(fired(it)) } })
            .put("alertLog", JSONArray(p.alertLog))

    fun diag(entries: List<DiagEntry>): JSONObject =
        JSONObject().put("entries", JSONArray().also { a -> entries.forEach { a.put(JSONObject().put("atMs", it.atMs).put("code", it.code).put("detail", it.detail)) } })

    // ---- what the page sends ----

    private fun str(o: JSONObject, key: String): String = (o.opt(key) as? String)?.takeIf { it.isNotEmpty() } ?: throw BadArgument("$key must be a non-empty string")

    private fun long(o: JSONObject, key: String): Long {
        val n = o.opt(key) as? Number ?: throw BadArgument("$key must be a number")
        val d = n.toDouble()
        if (d.isNaN() || d.isInfinite() || d != Math.floor(d)) throw BadArgument("$key must be a whole number")
        return n.toLong()
    }

    private fun int(o: JSONObject, key: String): Int {
        val v = long(o, key)
        if (v < Int.MIN_VALUE || v > Int.MAX_VALUE) throw BadArgument("$key is out of range")
        return v.toInt()
    }

    /** The operations of `applyStateOps`: each one is read strictly, and one bad one refuses the whole list. */
    fun parseOps(a: JSONArray?): List<StateOp> {
        if (a == null) throw BadArgument("ops must be an array")
        if (a.length() > MAX_OPS) throw BadArgument("too many ops")
        val out = ArrayList<StateOp>(a.length())
        for (i in 0 until a.length()) {
            val o = a.optJSONObject(i) ?: throw BadArgument("op $i must be an object")
            out.add(
                when (o.opt("op")) {
                    "fire" -> StateOp.Fire(str(o, "placeId"), long(o, "firedMs"), long(o, "rearmMs"), int(o, "lat5"), int(o, "lon5"), int(o, "radiusM"))
                    "left" -> StateOp.Left(str(o, "placeId"))
                    "rearm" -> StateOp.Rearm(str(o, "placeId"), long(o, "rearmMs"))
                    "forget" -> StateOp.Forget(str(o, "placeId"))
                    "log" -> StateOp.Log(long(o, "atMs"))
                    "pruneLog" -> StateOp.PruneLog(long(o, "beforeMs"))
                    else -> throw BadArgument("op $i has an unknown name")
                },
            )
        }
        return out
    }

    private fun idList(o: JSONObject, key: String): List<String>? {
        if (!o.has(key) || o.isNull(key)) return null
        val a = o.optJSONArray(key) ?: throw BadArgument("$key must be an array of ids")
        if (a.length() > MAX_IDS) throw BadArgument("$key is too long")
        return (0 until a.length()).map { a.opt(it) as? String ?: throw BadArgument("$key must hold only strings") }
    }

    private fun sets(o: JSONObject?): MarkSets? {
        if (o == null) return null
        return MarkSets(idList(o, "visited"), idList(o, "wanted"), idList(o, "hidden"))
    }

    /** `setMarks({ replace, add, remove })`. */
    fun marksChange(o: JSONObject): MarksChange {
        fun part(key: String): MarkSets? {
            if (!o.has(key) || o.isNull(key)) return null
            return sets(o.optJSONObject(key) ?: throw BadArgument("$key must be an object"))
        }
        return MarksChange(part("replace"), part("add"), part("remove"))
    }

    /** `configure`: the settings, checked as the design says (alerts.md 2.2), and handed on as the engine's own type. */
    fun checkSettings(o: JSONObject) {
        val keys = o.opt("layerKeys")
        if (keys != null && keys !is JSONArray) throw BadArgument("layerKeys must be an array")
        if (keys is JSONArray && keys.length() > MAX_LAYER_KEYS) throw BadArgument("layerKeys is longer than $MAX_LAYER_KEYS")
        val q = o.opt("quietHours")
        if (q != null && q !is JSONObject) throw BadArgument("quietHours must be an object")
        if (q is JSONObject) {
            for (k in listOf("startMin", "endMin")) {
                val v = q.opt(k) ?: continue
                val n = v as? Number ?: throw BadArgument("quietHours.$k must be a number")
                if (n.toInt() < 0 || n.toInt() > 1439 || n.toDouble() != Math.floor(n.toDouble())) throw BadArgument("quietHours.$k is outside 0..1439")
            }
        }
    }

    const val MAX_LAYER_KEYS = 64
    const val MAX_OPS = 1000
    const val MAX_IDS = 200_000
}
