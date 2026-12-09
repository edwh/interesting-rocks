package io.github.edwh.interestingrocks.alerts.platform

import android.content.Intent
import android.net.Uri

/** Notification ids and tags (alerts.md 6.2). */
object NotificationIds {
    const val STATUS = 1
    const val RESUME = 2
    const val PROBLEM = 3
    const val ALERT = 100
    const val SUMMARY = 101
    const val SUMMARY_TAG = "nearby-summary"
    const val GROUP_KEY = "io.github.edwh.interestingrocks.NEARBY"

    /** The notification for an alert, a later picture update and the confirmation share this tag, so each replaces the last. */
    fun alertTag(alertId: String): String = "alert-$alertId"
}

/**
 * The actions, extras, data addresses and component names of the intents a notification carries (alerts.md 6.4). The
 * receivers, the service and the tap router of the platform layer read intents with these helpers, so what is written
 * here and what is read there cannot drift.
 *
 * A `PendingIntent` is matched on action, data and component, not extras, so every intent of an alert has its own data
 * address; and an action looks its alert up by the id in the address, never by a place id.
 */
object Intents {
    private const val PREFIX = "io.github.edwh.interestingrocks.alerts."
    const val ACTION_VISITED = PREFIX + "ACTION_VISITED"
    const val ACTION_NOT_NOW = PREFIX + "ACTION_NOT_NOW"
    const val ACTION_STOP = PREFIX + "ACTION_STOP"
    const val ACTION_STATUS_DISMISSED = PREFIX + "ACTION_STATUS_DISMISSED"
    const val ACTION_RESUME = PREFIX + "ACTION_RESUME"

    /** From the plugin's `start`, to the service, while the app is visible. */
    const val ACTION_START = PREFIX + "ACTION_START"

    /** The silence timer's alarm (alerts.md 8.3), to [RECEIVER_CLASS]; [EXTRA_SILENCE_TOKEN] says which wait it was. */
    const val ACTION_SILENCE = PREFIX + "ACTION_SILENCE"
    const val EXTRA_SILENCE_TOKEN = "ir.silenceToken"

    /** The id the tap router records: an alert id, `status`, or `problem-<code>`. */
    const val EXTRA_TAP_ID = "ir.tapId"
    const val EXTRA_NAVIGATE = "ir.navigate"

    /** The app's own activity (the Capacitor activity of the app module) and the two components of this plugin. */
    const val ACTIVITY_CLASS = "io.github.edwh.interestingrocks.MainActivity"
    const val RECEIVER_CLASS = "io.github.edwh.interestingrocks.alerts.platform.ActionReceiver"
    const val SERVICE_CLASS = "io.github.edwh.interestingrocks.alerts.platform.ExploreService"

    const val SCHEME = "ir-alert"
    const val WHAT_VISITED = "visited"
    const val WHAT_SNOOZE = "snooze"

    fun tapUri(tapId: String): String = "$SCHEME://tap/$tapId"

    /** The Directions fallback: the same tap with the navigate extra, at its own address so it does not replace the tap. */
    fun navigateUri(alertId: String): String = "$SCHEME://tap/$alertId/navigate"

    fun actUri(alertId: String, what: String): String = "$SCHEME://act/$alertId/$what"

    fun svcUri(what: String): String = "$SCHEME://svc/$what"

    private fun segments(i: Intent, host: String): List<String>? {
        val d = i.data ?: return null
        if (d.scheme != SCHEME || d.host != host) return null
        return d.pathSegments
    }

    /** The tap id of a notification tap: the extra, else the first path segment of a tap address. */
    fun tapIdOf(i: Intent): String? = i.getStringExtra(EXTRA_TAP_ID) ?: segments(i, "tap")?.firstOrNull()

    /** The alert id of an action address (`ir-alert://act/<alertId>/<what>`), or null. */
    fun alertIdOf(i: Intent): String? = segments(i, "act")?.getOrNull(0)

    /** The last part of an action address: `visited` or `snooze`. */
    fun whatOf(i: Intent): String? = segments(i, "act")?.getOrNull(1)

    /** Whether a tap intent asks for the distance and bearing view of the place. */
    fun navigateOf(i: Intent): Boolean = i.getBooleanExtra(EXTRA_NAVIGATE, false)

    internal fun parse(s: String): Uri = Uri.parse(s)
}
