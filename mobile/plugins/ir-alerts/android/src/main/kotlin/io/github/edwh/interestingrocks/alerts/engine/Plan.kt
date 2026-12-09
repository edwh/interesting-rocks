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
}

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

    /** The elapsed time at which [silence] may next change something, or null when only a position can. */
    fun silenceDue(state: PlanState, current: RequestPlan): Long? {
        val quiet = state.quietSinceMs ?: return null
        state.burstAtMs?.let { return it + Policy.planSilenceBurstMs }
        var due: Long? = null
        val since = state.slowerSinceMs
        if (since != null && state.lastInput != null) due = since + Policy.planSlowerHoldMs
        if (state.level != 0) {
            val w = quiet + silenceWaitMs(current, state.bursts)
            due = if (due == null) w else minOf(due, w)
        }
        return due
    }

    /**
     * The silence rule (alerts.md 4.7 rule 6), run when no position has come: the first call starts the clock. A slower level
     * wanted for 60 s by the last position is taken. At a level that is not already high accuracy, no position for
     * [silenceWaitMs] asks for high accuracy, level 0, for at most [Policy.planSilenceBurstMs]; if that finds nothing, the
     * level and request from before come back and the clock starts again. Returns the request now in force. The TypeScript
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
