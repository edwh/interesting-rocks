package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.Nearness
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.QuietHours
import io.github.edwh.interestingrocks.alerts.engine.Units
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Reads `active.json` (data.md 11.2). Only the current version matters to the alert code. */
object ActiveJson {
    /** Null for text that is not a pointer this code understands (not JSON, another format, no current version, a field missing). */
    fun parse(text: String): ActiveVersion? {
        return try {
            val root = JSONObject(text)
            if (root.optInt("format", -1) != 1) return null
            val cur = root.optJSONObject("current") ?: return null
            ActiveVersion(
                dataVersion = cur.getString("dataVersion"),
                contentHash = cur.getString("contentHash"),
                schemaVersion = cur.getInt("schemaVersion"),
                pointsFormat = cur.getInt("pointsFormat"),
                dbName = cur.getString("dbName"),
                pointsFile = cur.getString("pointsFile"),
                photoBase = if (cur.isNull("photoBase")) null else cur.optString("photoBase").ifEmpty { null },
            )
        } catch (e: JSONException) {
            null
        }
    }
}

/** `AlertSettings` as the page sends them to `configure` (core/src/ports/alerts.ts); a bad or missing value takes its default. */
object SettingsJson {
    private val AUTO_STOP = setOf(0, 3, 8, 24)

    fun parse(text: String): AlertSettings {
        val d = AlertSettings()
        val o = try { JSONObject(text) } catch (e: JSONException) { return d }
        return AlertSettings(
            layerKeys = strings(o.opt("layerKeys")) ?: d.layerKeys,
            highlightsOnly = o.opt("highlightsOnly") as? Boolean ?: d.highlightsOnly,
            onlyUnvisited = o.opt("onlyUnvisited") as? Boolean ?: d.onlyUnvisited,
            nearness = (o.opt("nearness") as? String)?.let { s -> Nearness.values().firstOrNull { it.wire == s } } ?: d.nearness,
            buzz = (o.opt("buzz") as? String)?.let { s -> BuzzStyle.values().firstOrNull { it.wire == s } } ?: d.buzz,
            quietHours = quiet(o.optJSONObject("quietHours"), d.quietHours),
            includeVehicles = o.opt("includeVehicles") as? Boolean ?: d.includeVehicles,
            units = (o.opt("units") as? String)?.let { s -> Units.values().firstOrNull { it.wire == s } } ?: d.units,
            showNamesOnLockScreen = o.opt("showNamesOnLockScreen") as? Boolean ?: d.showNamesOnLockScreen,
            pictures = o.opt("pictures") as? Boolean ?: d.pictures,
            autoStopHours = (o.opt("autoStopHours") as? Number)?.toInt()?.takeIf { it in AUTO_STOP } ?: d.autoStopHours,
        )
    }

    private fun strings(v: Any?): List<String>? {
        if (v !is JSONArray) return null
        return (0 until v.length()).mapNotNull { v.opt(it) as? String }
    }

    private fun minute(v: Any?, default: Int): Int = (v as? Number)?.toInt()?.coerceIn(0, 1439) ?: default

    private fun quiet(o: JSONObject?, d: QuietHours): QuietHours =
        if (o == null) d else QuietHours(o.opt("enabled") as? Boolean ?: d.enabled, minute(o.opt("startMin"), d.startMin), minute(o.opt("endMin"), d.endMin))

    fun toJson(s: AlertSettings): String =
        JSONObject()
            .put("layerKeys", JSONArray(s.layerKeys))
            .put("highlightsOnly", s.highlightsOnly)
            .put("onlyUnvisited", s.onlyUnvisited)
            .put("nearness", s.nearness.wire)
            .put("buzz", s.buzz.wire)
            .put("quietHours", JSONObject().put("enabled", s.quietHours.enabled).put("startMin", s.quietHours.startMin).put("endMin", s.quietHours.endMin))
            .put("includeVehicles", s.includeVehicles)
            .put("units", s.units.wire)
            .put("showNamesOnLockScreen", s.showNamesOnLockScreen)
            .put("pictures", s.pictures)
            .put("autoStopHours", s.autoStopHours)
            .toString()
}

/** What `configure` and `setDataFiles` stored in `meta` (alerts.md 5.2), read and written in one step each. */
class AlertConfig(private val store: AlertStore) {
    fun settings(): AlertSettings = store.getMeta("settings_json")?.let { SettingsJson.parse(it) } ?: AlertSettings()

    fun disclosureVersion(): Int = store.getMeta("disclosure_version")?.toIntOrNull() ?: 0

    fun userAgent(): String = store.getMeta("user_agent") ?: DEFAULT_USER_AGENT

    /**
     * Whether an alert may carry "Mark visited" (decision I-25: only while the person is signed in in the app). False
     * when `configure` never said so, as from an app before the rule.
     */
    fun canMarkVisited(): Boolean = store.getMeta("can_mark_visited") == "1"

    /**
     * The account a visit marked on a notification belongs to (decision I-36: the sync id of the account signed in, as
     * `configure` last named it), recorded with each outbox row. Null while marking is not allowed or none was named.
     */
    fun markAccount(): String? = store.getMeta("mark_account")?.takeIf { it.isNotEmpty() && canMarkVisited() }

    /** The values of `configure`, stored together. A missing `canMarkVisited` is stored as not allowed; the account is kept only while it is allowed. */
    fun saveSettings(settings: AlertSettings, disclosureVersion: Int, userAgent: String, canMarkVisited: Boolean = false, markAccount: String? = null) {
        store.putMetaAll(
            mapOf(
                "settings_json" to SettingsJson.toJson(settings),
                "disclosure_version" to disclosureVersion.toString(),
                "user_agent" to userAgent,
                "can_mark_visited" to if (canMarkVisited) "1" else "0",
                "mark_account" to if (canMarkVisited) (markAccount ?: "") else "",
            ),
        )
    }

    /** Null unless all four values are there. */
    fun storedDataFiles(): StoredDataFiles? {
        val points = store.getMeta("points_path") ?: return null
        val places = store.getMeta("places_path") ?: return null
        val version = store.getMeta("data_version") ?: return null
        val hash = store.getMeta("content_hash") ?: return null
        return StoredDataFiles(points, places, version, hash)
    }

    fun saveDataFiles(f: StoredDataFiles) {
        store.putMetaAll(
            mapOf("points_path" to f.pointsPath, "places_path" to f.placesPath, "data_version" to f.dataVersion, "content_hash" to f.contentHash),
        )
    }

    /** Whether the person has seen the disclosure the plugin needs (core's `requiredDisclosureVersion`). */
    fun disclosureAccepted(): Boolean = disclosureVersion() >= Policy.requiredDisclosureVersion

    companion object {
        const val DEFAULT_USER_AGENT = "InterestingRocks"
    }
}
