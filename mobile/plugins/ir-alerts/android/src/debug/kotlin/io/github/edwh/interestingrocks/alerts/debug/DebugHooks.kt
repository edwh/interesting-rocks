package io.github.edwh.interestingrocks.alerts.debug

import android.app.Activity
import android.content.Intent
import android.util.Log
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.Priority
import io.github.edwh.interestingrocks.alerts.platform.AlertRuntime
import io.github.edwh.interestingrocks.alerts.platform.CallReply
import io.github.edwh.interestingrocks.alerts.platform.JsonArgs
import io.github.edwh.interestingrocks.alerts.platform.OffsetClock
import io.github.edwh.interestingrocks.alerts.platform.PluginHandlers
import io.github.edwh.interestingrocks.alerts.platform.RunState
import io.github.edwh.interestingrocks.alerts.platform.WireJson
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/**
 * The debug-only hooks (alerts.md 11): put a position in as the location callback would, write the state out for a test to
 * read, move the clock, reset, and log the plan. Everything here runs on the engine thread. This source set exists only in the
 * debug variant; the release variant has an empty object of the same name.
 */
object DebugHooks {
    const val PREFIX = "io.github.edwh.interestingrocks.alerts.debug."
    const val INJECT_FIX = PREFIX + "INJECT_FIX"
    const val DUMP_STATE = PREFIX + "DUMP_STATE"
    const val SET_CLOCK = PREFIX + "SET_CLOCK"
    const val RESET = PREFIX + "RESET"
    const val PLAN_LOG = PREFIX + "PLAN_LOG"
    const val PRIORITY = PREFIX + "PRIORITY"
    const val LOG_TAG = "IrAlertsPlan"

    /** Where `DUMP_STATE` writes (under the app's files folder, readable with `run-as`). */
    const val STATE_FILE = "debug/state.json"

    /** Debug launch extras of the main activity (alerts.md 11): settings applied like `configure`, and a start like the page's. */
    const val EXTRA_SETTINGS = "ir_debug_settings"
    const val EXTRA_AUTOSTART = "ir_debug_autostart"

    fun onResume(activity: Activity?, rt: AlertRuntime, handlers: PluginHandlers) {
        val intent = activity?.intent ?: return
        val settings = intent.getStringExtra(EXTRA_SETTINGS)
        val autostart = intent.getBooleanExtra(EXTRA_AUTOSTART, false)
        // Taken once: a later resume of the same activity does not apply them again.
        intent.removeExtra(EXTRA_SETTINGS)
        intent.removeExtra(EXTRA_AUTOSTART)
        if (settings != null) applySettings(rt, handlers, settings)
        if (autostart) handlers.start(LogReply("autostart"))
    }

    private fun applySettings(rt: AlertRuntime, handlers: PluginHandlers, json: String) {
        val o = try {
            JSONObject(json)
        } catch (e: org.json.JSONException) {
            Log.w(LOG_TAG, "ir_debug_settings is not JSON")
            return
        }
        val args = JSONObject()
            .put("settings", o)
            .put("disclosureVersion", maxOf(rt.config.disclosureVersion(), Policy.requiredDisclosureVersion))
            .put("userAgent", rt.config.userAgent())
        handlers.configure(JsonArgs(args), LogReply("settings"))
    }

    private class LogReply(private val what: String) : CallReply {
        override fun resolve(json: JSONObject?) {
            Log.d(LOG_TAG, "$what ok")
        }

        override fun reject(code: String, message: String) {
            Log.w(LOG_TAG, "$what refused: $code")
        }
    }

    /** One broadcast of the debug receiver. */
    fun handle(rt: AlertRuntime, intent: Intent) {
        val now = rt.clock.wallMs()
        when (intent.action) {
            INJECT_FIX -> {
                if (!intent.hasExtra("lat") || !intent.hasExtra("lon")) {
                    Log.w(LOG_TAG, "INJECT_FIX needs lat and lon")
                    return
                }
                val wall = if (intent.hasExtra("wall")) intent.getLongExtra("wall", now) else now
                val elapsed = if (intent.hasExtra("elapsed")) intent.getLongExtra("elapsed", 0) else rt.clock.elapsedMs()
                val speed = if (intent.hasExtra("speed")) intent.getFloatExtra("speed", 0f).toDouble() else null
                val fix = Fix(
                    wall,
                    elapsed,
                    intent.getDoubleExtra("lat", 0.0),
                    intent.getDoubleExtra("lon", 0.0),
                    intent.getFloatExtra("acc", 10f).toDouble(),
                    speed,
                    rt.clock.utcOffsetMin(wall),
                )
                injectFix(rt, fix)
            }
            DUMP_STATE -> dumpState(rt)
            SET_CLOCK -> rt.clock = OffsetClock(rt.seams.clock, intent.getLongExtra("offset_ms", 0L))
            RESET -> reset(rt)
            PLAN_LOG -> setPlanLog(rt, intent.getBooleanExtra("on", false))
            PRIORITY -> rt.controller.planTransform = if (intent.getBooleanExtra("high", false)) { p -> p.copy(priority = Priority.HIGH) } else null
        }
    }

    /** Hands the fix to the engine as a location callback would, whether or not the service runs. */
    fun injectFix(rt: AlertRuntime, fix: Fix) {
        rt.ensureLoaded()
        if (rt.controller.phase == RunState.RUNNING) rt.controller.onFix(fix) else rt.flow?.onFix(fix)
    }

    fun setPlanLog(rt: AlertRuntime, on: Boolean) {
        rt.controller.planObserver = if (on) { p -> Log.d(LOG_TAG, "plan level=${p.level} ${p.priority.wire} interval=${p.intervalMs} dist=${p.minDistM} delay=${p.maxDelayMs}") } else null
    }

    /** `clearHistory()`, and the marks, the outbox and every `explore_*` key emptied. */
    fun reset(rt: AlertRuntime) {
        rt.controller.stop()
        rt.store.clearHistory()
        val db = rt.store.writableDatabase
        db.execSQL("DELETE FROM marks")
        db.execSQL("DELETE FROM outbox")
        db.execSQL("DELETE FROM meta WHERE key LIKE 'explore_%'")
        rt.clearEngineState()
        rt.reloadEngine()
    }

    /**
     * The driving latch's volatile state (trips.md 6.2), read from the engine's private fields so that the engine itself is
     * not changed for a test: `driving`, `lastFastMs`, and `travelFrom`, `fastSeen`, `walkFrom` and `last` (the last accepted fix)
     * as { lat, lon, elapsedMs } or null; `speedSmooth`, step 5's smoothed speed (the 13 mph gate); with `elapsedNowMs`, the clock they are measured on. For the emulator walk EM-ALERT-16, which says where a walk
     * could begin. Null fields when a name is not there (an engine of another version).
     */
    private fun latch(engine: Any): JSONObject {
        fun field(name: String): Any? = try {
            engine.javaClass.getDeclaredField(name).apply { isAccessible = true }.get(engine)
        } catch (e: ReflectiveOperationException) {
            null
        }
        fun pos(p: Any?): Any {
            if (p == null) return JSONObject.NULL
            fun f(n: String) = p.javaClass.getDeclaredField(n).apply { isAccessible = true }.get(p)
            return try {
                JSONObject().put("lat", f("lat")).put("lon", f("lon")).put("elapsedMs", f("elapsedMs"))
            } catch (e: ReflectiveOperationException) {
                JSONObject.NULL
            }
        }
        return JSONObject()
            .put("driving", field("driving") ?: JSONObject.NULL)
            .put("lastFastMs", field("lastFastMs") ?: JSONObject.NULL)
            .put("travelFrom", pos(field("travelFrom")))
            .put("fastSeen", pos(field("fastSeen")))
            .put("walkFrom", pos(field("walkFrom")))
            .put("last", pos(field("last")))
            .put("speedSmooth", field("speedSmooth") ?: JSONObject.NULL)
            .put("elapsedNowMs", android.os.SystemClock.elapsedRealtime())
    }

    /** `files/debug/state.json`: the meta, the told places, the alert log, the marks counts, the outbox, the alerts, the engine's plan, the status and the diagnostics. */
    fun dumpState(rt: AlertRuntime): File {
        val db = rt.store.readableDatabase
        fun rows(sql: String): JSONArray {
            val out = JSONArray()
            db.rawQuery(sql, null).use { c ->
                while (c.moveToNext()) {
                    val o = JSONObject()
                    for (i in 0 until c.columnCount) o.put(c.getColumnName(i), if (c.isNull(i)) JSONObject.NULL else c.getString(i))
                    out.put(o)
                }
            }
            return out
        }
        val meta = JSONObject()
        db.rawQuery("SELECT key, value FROM meta ORDER BY key", null).use { c -> while (c.moveToNext()) meta.put(c.getString(0), c.getString(1)) }
        val counts = rt.store.markCounts()
        val plan = rt.engine?.currentRequest()
        val state = JSONObject()
            .put("meta", meta)
            .put("engineState", WireJson.engineState(rt.store.loadEngineState()))
            .put("marks", JSONObject().put("visited", counts.visited).put("wanted", counts.wanted).put("hidden", counts.hidden))
            .put("outbox", rows("SELECT seq, id, alert_id AS alertId, place_id AS placeId, at_ms AS atMs, acked, account FROM outbox ORDER BY seq"))
            .put("alerts", rows("SELECT alert_id AS alertId, kind, place_ids AS placeIds, created_ms AS createdMs, tapped_ms AS tappedMs, consumed FROM alerts ORDER BY created_ms"))
            .put("plan", plan?.let { JSONObject().put("level", it.level).put("priority", it.priority.wire).put("intervalMs", it.intervalMs).put("minDistM", it.minDistM).put("maxDelayMs", it.maxDelayMs) } ?: JSONObject.NULL)
            .put("lastDecision", rt.flow?.lastDecision ?: JSONObject.NULL)
            .put("status", WireJson.status(rt.controller.status()))
            .put("latch", rt.engine?.let { latch(it) } ?: JSONObject.NULL)
            .put("diag", WireJson.diag(rt.store.readDiag()).getJSONArray("entries"))
        val file = File(rt.context.filesDir, STATE_FILE)
        file.parentFile?.mkdirs()
        file.writeText(state.toString(2), Charsets.UTF_8)
        return file
    }
}
