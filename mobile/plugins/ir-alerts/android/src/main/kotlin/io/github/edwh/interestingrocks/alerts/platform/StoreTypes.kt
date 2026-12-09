package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.AlertKind

// The rows and results of the native store (alerts.md section 10). Plain data; the store is the only thing that
// reads or writes the tables.

/** A row of `alerts`: what a notification (or the in-app card) was about. `placeIds` has the lead place first. */
data class AlertRow(
    val alertId: String,
    val kind: AlertKind,
    val placeIds: List<String>,
    val createdMs: Long,
    val tappedMs: Long?,
    val consumed: Boolean,
)

/** What the outbox row remembers of the place (alerts.md 7.1): no position beyond the place's own, never the person's. */
data class VisitSnapshot(val name: String, val layerKey: String, val lat5: Int, val lon5: Int)

/** A row of `outbox` as the page's `drainOutbox` returns it (core's AlertOutboxRow). */
data class OutboxEntry(
    val id: String,
    val seq: Long,
    val alertId: String,
    val placeId: String,
    val atMs: Long,
    val snapshot: VisitSnapshot?,
    /** The account the visit was marked for (I-36); null on a row from before the rule. */
    val account: String? = null,
)

data class DrainResult(val rows: List<OutboxEntry>, val remaining: Int)

/** What "Mark visited" did (alerts.md 7.2). `pending` is the number of unacknowledged outbox rows after it. */
sealed class VisitResult {
    data class Recorded(val pending: Int) : VisitResult()

    /** This alert and place were already marked: nothing changed. */
    data class AlreadyRecorded(val pending: Int) : VisitResult()

    /** The alert row is missing, expired, or does not hold the place: nothing was written. */
    object AlertMissing : VisitResult()
}

/** Place ids per kind of mark; a null set is "not mentioned". */
data class MarkSets(
    val visited: Collection<String>? = null,
    val wanted: Collection<String>? = null,
    val hidden: Collection<String>? = null,
)

/** The `setMarks` argument of the plugin: replace, add and remove are applied in that order. */
data class MarksChange(val replace: MarkSets? = null, val add: MarkSets? = null, val remove: MarkSets? = null)

data class MarkCounts(val visited: Int, val wanted: Int, val hidden: Int)

/** The three mark lists as place ids, to rebuild the in-memory marks after a data swap. */
data class MarkIds(val visited: List<String>, val wanted: List<String>, val hidden: List<String>)

/** An alert that was tapped and not yet taken by the page. */
data class TapRow(val alertId: String, val kind: AlertKind, val placeIds: List<String>, val tappedMs: Long, val navigate: Boolean = false)

data class DiagEntry(val atMs: Long, val code: String, val detail: String)

/**
 * A seam for tests: the store calls `at(point)` inside each transaction at the named points, so a test can throw there
 * and show the transaction rolled back whole (the same as a process death before the commit).
 */
fun interface StoreHook {
    fun at(point: String)
}
