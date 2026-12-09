package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.ActionType
import io.github.edwh.interestingrocks.alerts.engine.AlertEngine
import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.Decision
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.MarkKind
import io.github.edwh.interestingrocks.alerts.engine.Marks
import io.github.edwh.interestingrocks.alerts.engine.PlaceDirectory
import io.github.edwh.interestingrocks.alerts.engine.StateOp
import io.github.edwh.interestingrocks.alerts.engine.Status

/** Where an alert went. */
enum class RouteTaken {
    /** No alert. */
    NONE,

    /** A notification was posted. */
    NOTIFICATION,

    /** The page was given the alert (the app is open), and no notification was posted. */
    IN_APP,

    /** An alert was due and recorded, but notifications or the channel are off, so nothing was posted. */
    BLOCKED,
}

/** The answer to a fix: the engine's decision (with the plan to request next), and what was done about it. */
data class FlowResult(val decision: Decision, val alertId: String?, val route: RouteTaken)

/**
 * "Decide on a fix": the one call the location callback makes (on the engine thread). The engine decides; when it raises an
 * alert the alert row, the told places and the time of the last alert are stored in one transaction, and only then is the
 * notification posted (or the alert handed to the open page), so a crash between the two can lose a notification but never
 * repeat one. Operations of a fix with no alert are stored too.
 */
class AlertFlow(
    private val engine: AlertEngine,
    private val store: AlertStore,
    private val notifier: Notifier,
    private val ids: IdSource,
    private val settings: () -> AlertSettings,
    private val appVisible: () -> Boolean,
    /** Whether the notification offers "Mark visited" (decision I-25: what `configure` last said; not allowed unless told). */
    private val canMarkVisited: () -> Boolean = { false },
    /**
     * Given the alert id and model when the app is open (alerts.md 6.6): the plugin's `alertShown` event. True when a listener
     * heard it; false when the page has none yet (D-ALERT-15: "If no listener is attached it posts the notification").
     */
    private val onAlertShown: (alertId: String, model: AlertModel) -> Boolean,
) {
    /** What the engine decided on the last position: `alert`, or the reason for none (a debug build writes it into its state dump). */
    @Volatile
    var lastDecision: String? = null
        private set

    fun onFix(fix: Fix): FlowResult {
        val decision = engine.onFix(fix)
        lastDecision = if (decision.status == Status.ALERT) "alert" else decision.reason?.wire
        val model = decision.alert
        if (decision.status != Status.ALERT || model == null) {
            if (decision.ops.isNotEmpty()) store.applyOps(decision.ops)
            return FlowResult(decision, null, RouteTaken.NONE)
        }
        val alertId = ids.alertId()
        store.recordAlert(alertId, model, fix.wallMs, decision.ops)
        // The activity resumes seconds before the page attaches its listener (stage B), and a WebView reload opens the same
        // gap: an alert nobody hears is posted as a notification instead of being lost (AN-04, review 2).
        if (appVisible() && onAlertShown(alertId, model)) {
            return FlowResult(decision, alertId, RouteTaken.IN_APP)
        }
        val s = settings()
        val outcome = notifier.showAlert(AlertPost(alertId, model, fix.wallMs, s.buzz, s.showNamesOnLockScreen, canMarkVisited = canMarkVisited()))
        return FlowResult(decision, alertId, if (outcome == PostOutcome.BLOCKED) RouteTaken.BLOCKED else RouteTaken.NOTIFICATION)
    }
}

/** What an action on an alert did. */
sealed class ActionOutcome {
    /** Marked visited; `pending` outbox rows now wait for the page (emit `outboxChanged`). */
    data class Visited(val pending: Int) : ActionOutcome()

    data class AlreadyVisited(val pending: Int) : ActionOutcome()

    object NotNowDone : ActionOutcome()

    /** The alert is not in the store, or has expired; its notification was removed. */
    object Missing : ActionOutcome()

    /** Mark visited on an alert of several places, which has no such action. */
    object NotAllowed : ActionOutcome()
}

/**
 * "Apply an action": what the buttons of a notification do (alerts.md 7.2, I-09, I-10). Each looks the alert up by its id in
 * the store, never trusting a place id from the intent.
 */
class AlertActions(
    private val store: AlertStore,
    private val notifier: Notifier,
    private val ids: IdSource,
    /** The directory of the loaded data, or null when none is loaded (the snapshot is then left empty). */
    private val directory: () -> PlaceDirectory?,
    /** The in-memory marks, or null when none are loaded. */
    private val marks: () -> Marks?,
    /** `AlertEngine::onAction`. */
    private val engineOps: (ActionType, Collection<String>, Long) -> List<StateOp>,
    /** Whether marking is allowed now (decision I-25: what `configure` last said; not allowed unless told). */
    private val canMarkVisited: () -> Boolean = { false },
    /** The account signed in now, recorded with the row (decision I-36: what `configure` last named), or null. */
    private val markAccount: () -> String? = { null },
) {
    /**
     * Mark visited: one transaction for the outbox row and the visited mark, then the in-memory mark, then the notification is
     * replaced by the confirmation. No position and no report: the row holds the place id, the time and a snapshot of the place.
     * When marking is not allowed (signed out, I-25) an action from an older notification writes nothing and leaves the
     * notification as it is, so a tap on it still opens the place.
     */
    fun visited(alertId: String, nowMs: Long): ActionOutcome {
        if (!canMarkVisited()) return ActionOutcome.NotAllowed
        val row = store.getAlert(alertId)
        if (row == null) {
            notifier.cancelAlert(alertId)
            return ActionOutcome.Missing
        }
        if (row.kind != AlertKind.SINGLE) return ActionOutcome.NotAllowed
        val placeId = row.placeIds.first()
        val dir = directory()
        val n = dir?.nOfIds(listOf(placeId))?.get(placeId)
        val info = if (dir != null && n != null) dir.place(n) else null
        val snapshot = info?.let { p ->
            val layerKey = dir!!.layers().firstOrNull { it.idx == p.layerIdx }?.key
            if (layerKey == null) null else VisitSnapshot(p.name, layerKey, p.lat5, p.lon5)
        }
        val result = store.visit(alertId, placeId, snapshot, nowMs, ids.uuid(), nowMs, engineOps(ActionType.VISITED, listOf(placeId), nowMs), markAccount())
        return when (result) {
            VisitResult.AlertMissing -> {
                notifier.cancelAlert(alertId)
                ActionOutcome.Missing
            }
            is VisitResult.Recorded -> done(alertId, n, info?.name).let { ActionOutcome.Visited(result.pending) }
            is VisitResult.AlreadyRecorded -> done(alertId, n, info?.name).let { ActionOutcome.AlreadyVisited(result.pending) }
        }
    }

    private fun done(alertId: String, n: Int?, name: String?) {
        if (n != null) marks()?.add(MarkKind.VISITED, n)
        notifier.confirmVisited(alertId, name)
    }

    /** Not now: the engine shortens each place's silence to 24 hours at most, the operations are stored, the notification goes. */
    fun notNow(alertId: String, nowMs: Long): ActionOutcome {
        val row = store.getAlert(alertId)
        if (row == null) {
            notifier.cancelAlert(alertId)
            return ActionOutcome.Missing
        }
        val ops = engineOps(ActionType.NOT_NOW, row.placeIds, nowMs)
        if (ops.isNotEmpty()) store.applyOps(ops)
        notifier.cancelAlert(alertId)
        return ActionOutcome.NotNowDone
    }
}
