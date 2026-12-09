package io.github.edwh.interestingrocks.alerts.platform

import android.content.Intent
import io.github.edwh.interestingrocks.alerts.engine.AlertKind

/** What a tap was on (core's `NotificationTap.kind`). */
enum class TapKind(val wire: String) { PLACE("place"), PLACES("places"), PROBLEM("problem"), STATUS("status") }

/** A tap as the page receives it (core's `NotificationTap`). */
data class TapInfo(
    val tapId: String,
    val kind: TapKind,
    val placeIds: List<String>,
    val navigate: Boolean,
    /** The problem's wire code for a problem tap, else null. */
    val problem: String?,
)

/**
 * The bookkeeping of taps (alerts.md 7.5). `accept` runs for the launch intent (cold start) and for each new intent
 * (warm); it records an alert's tap in the store so a page that starts later can take it, and gives back what to tell a
 * page that is running now. Each alert tap is one shot: once the page has taken it, a second delivery of the same intent
 * finds it consumed and does nothing. Status and problem taps have fixed ids and no row.
 */
class TapBook(private val store: AlertStore) {
    private val fixed = ArrayList<TapInfo>()

    /** Null when the intent is not a tap to act on. */
    @Synchronized
    fun accept(intent: Intent?, nowMs: Long): TapInfo? {
        if (intent == null) return null
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        val id = Intents.tapIdOf(intent) ?: return null
        val navigate = Intents.navigateOf(intent)
        if (id == STATUS_ID) return TapInfo(id, TapKind.STATUS, emptyList(), false, null).also { fixed.add(it) }
        if (id.startsWith(PROBLEM_PREFIX)) {
            val code = id.removePrefix(PROBLEM_PREFIX)
            if (ProblemKind.ofWire(code) == null) return null
            return TapInfo(id, TapKind.PROBLEM, emptyList(), false, code).also { fixed.add(it) }
        }
        if (!store.markTapped(id, nowMs, navigate)) return null
        val row = store.getAlert(id) ?: return null
        return TapInfo(id, if (row.kind == AlertKind.CLUSTER) TapKind.PLACES else TapKind.PLACE, row.placeIds, navigate, null)
    }

    /**
     * What the page takes at start-up: every tapped alert not yet taken, oldest tap first, then the status and problem taps
     * made while no page was listening (handed over once).
     */
    @Synchronized
    fun pending(): List<TapInfo> {
        val rows = store.takeTaps().map { TapInfo(it.alertId, if (it.kind == AlertKind.CLUSTER) TapKind.PLACES else TapKind.PLACE, it.placeIds, it.navigate, null) }
        val out = rows + fixed
        fixed.clear()
        return out
    }

    /** The page has acted on the tap: false when it was already taken or is not an alert's. */
    fun ack(tapId: String): Boolean = store.consumeTap(tapId)

    private companion object {
        const val STATUS_ID = NotificationFactory.STATUS_TAP_ID
        const val PROBLEM_PREFIX = "problem-"
    }
}
