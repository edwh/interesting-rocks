package io.github.edwh.interestingrocks.alerts.engine

/** How the plan has moved: the current level, and since when a slower level has been wanted (alerts.md 4.7). */
class PlanState(
    /** 0 to 3 as the table of section 4.7; 4 is the stationary row. Exploring starts at level 1. */
    var level: Int = 1,
    /** Elapsed ms since a slower level than the current one has been wanted continuously; null when it is not wanted. */
    var slowerSinceMs: Long? = null,
)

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
}
