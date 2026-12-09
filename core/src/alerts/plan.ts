// The request plan (alerts.md 4.7): how often the phone is asked for a position, from how far the nearest place is.
import { distM, roundHalfUp } from './geo'
import type { Policy } from './policy'
import type { RequestPlan } from './types'

type Level = 0 | 1 | 2 | 3 | 4

/** The stationary row, "S" in the design. */
export const LEVEL_STATIONARY = 4

export interface PlanState {
  level: Level
  /** Elapsed ms since a slower level than the current one has been wanted continuously; null when it is not wanted. */
  slowerSinceMs: number | null
  /** The silence rule (alerts.md 4.7 rule 6): elapsed ms of the last position that moved the plan, or of the first
   * silence step when none has come yet; null until either. */
  quietSinceMs: number | null
  /** When high accuracy was asked for because no position came; null when that is not under way. */
  burstAtMs: number | null
  /** The level and request that were in force before it, to go back to if it finds nothing. */
  burstFrom: { level: Level; request: RequestPlan } | null
  /** Times of high accuracy in a row since a position showed the phone 50 m from where it stood. */
  bursts: number
  /** What the last position gave the plan, so that a slower level wanted for 60 s is taken with no further position. */
  lastInput: PlanInput | null
  /** The last position too coarse to decide on that asked for high accuracy (rule 7); null when none has since exploring
   * started or since a precise position showed the phone moved 50 m. */
  coarseAnchor: CoarseSpot | null
}

/** Where a position too coarse to decide on put the phone, and how sure it was. */
export interface CoarseSpot {
  lat: number
  lon: number
  accM: number
}

/** Exploring starts at level 1. */
export function initialPlanState(): PlanState {
  return { level: 1, slowerSinceMs: null, quietSinceMs: null, burstAtMs: null, burstFrom: null, bursts: 0, lastInput: null, coarseAnchor: null }
}

/** The level the situation asks for: the stationary row first, then the rows by the nearest place. */
export function wantedLevel(nearestM: number | null, inside: boolean, stationary: boolean, policy: Policy): Level {
  if (stationary && !inside) return LEVEL_STATIONARY
  if (inside) return 0
  if (nearestM === null) return 3
  for (const row of policy.planLevels) {
    if (row.level < 3 && row.belowM !== null && nearestM < row.belowM) return row.level as Level
  }
  return 3
}

/** The request for a level. Levels 1 to 3 are capped so a walker cannot cross the gap between two positions. */
export function requestFor(level: Level, nearestM: number | null, speedSmooth: number | null, policy: Policy): RequestPlan {
  const row = policy.planLevels.find((r) => r.level === level)
  if (!row) throw new Error(`no plan row for level ${level}`)
  let intervalMs = row.intervalMs
  let maxDelayMs = row.maxDelayMs
  if (level >= 1 && level <= 3 && nearestM !== null) {
    const gapM = Math.max(0, nearestM - policy.planGapTriggerM)
    const vWorst = speedSmooth !== null && speedSmooth > policy.planFastAboveMps ? policy.planWorstFastMps : policy.planWorstWalkMps
    const capped = roundHalfUp(((gapM / vWorst) * 1000) / 2)
    intervalMs = Math.min(Math.max(capped, policy.planMinIntervalMs), row.intervalMs)
    maxDelayMs = row.maxDelayMs === 0 ? 0 : Math.min(row.maxDelayMs, 2 * intervalMs)
  }
  return { priority: row.priority, intervalMs, minDistM: row.minDistM, maxDelayMs, level }
}

export interface PlanInput {
  nearestM: number | null
  speedSmooth: number | null
  stationary: boolean
  inside: boolean
  elapsedMs: number
}

/** Moves the plan state on by one position and returns the request. Faster is at once; slower waits 60 s. */
export function nextPlan(state: PlanState, input: PlanInput, policy: Policy): RequestPlan {
  // A position: the silence is over, and so is any high accuracy asked for because of it (from level 0 the
  // ordinary rules below step down).
  state.quietSinceMs = input.elapsedMs
  state.burstAtMs = null
  state.burstFrom = null
  state.lastInput = { ...input }
  const wanted = wantedLevel(input.nearestM, input.inside, input.stationary, policy)
  if (wanted <= state.level) {
    state.level = wanted
    state.slowerSinceMs = null
  } else {
    if (state.slowerSinceMs === null) state.slowerSinceMs = input.elapsedMs
    if (input.elapsedMs - state.slowerSinceMs >= policy.planSlowerHoldMs) {
      state.level = wanted
      state.slowerSinceMs = null
    }
  }
  return requestFor(state.level, input.nearestM, input.speedSmooth, policy)
}

/**
 * How long a request may give no position before high accuracy is asked for: the request's interval plus its maximum
 * delay (by then a position is overdue), doubled for each time of high accuracy in a row that did not find the phone
 * moved, and never more than `planSilenceMaxWaitMs` unless the request's own figure is longer.
 */
export function silenceWaitMs(current: RequestPlan, bursts: number, policy: Policy): number {
  const base = current.intervalMs + current.maxDelayMs
  const cap = Math.max(base, policy.planSilenceMaxWaitMs)
  let wait = base
  for (let i = 0; i < bursts && wait < cap; i++) wait *= 2
  return Math.min(wait, cap)
}

/** The elapsed time at which `silencePlan` may next change something, or null when nothing has started the clock. */
export function silenceDue(state: PlanState, current: RequestPlan, policy: Policy): number | null {
  if (state.quietSinceMs === null) return null
  if (state.burstAtMs !== null) return state.burstAtMs + policy.planSilenceBurstMs
  const due: number[] = []
  if (state.slowerSinceMs !== null && state.lastInput !== null) due.push(state.slowerSinceMs + policy.planSlowerHoldMs)
  if (state.level !== 0) due.push(state.quietSinceMs + silenceWaitMs(current, state.bursts, policy))
  else due.push(state.quietSinceMs + policy.planSilenceBurstMs)
  return Math.min(...due)
}

/**
 * A position too coarse to decide on (over the 60 m gate, with a known accuracy) for the plan (alerts.md 4.7 rule 7).
 * One that does not ask for level 0 is an ordinary position (`nextPlan`). One that does starts a burst of high accuracy,
 * bounded as the silence rule's are, when it is the first since exploring started or since a precise position showed the
 * phone moved, or when it lies farther from the last one that started a burst than their two accuracies together (the
 * phone has moved for sure, so the doubling starts again). Any other is not a position for the silence rule: it neither
 * ends a burst nor starts the clock again, and only does at its time what the silence rule had due by then. So a phone
 * lying still indoors gets high accuracy for at most `planSilenceBurstMs` at the silence rule's waits. A burst that
 * finds nothing gives way to the stationary level. Returns the request now in force.
 */
export function coarsePlan(state: PlanState, input: PlanInput, spot: CoarseSpot, current: RequestPlan, policy: Policy): RequestPlan {
  if (wantedLevel(input.nearestM, input.inside, input.stationary, policy) !== 0) return nextPlan(state, input, policy)
  const a = state.coarseAnchor
  if (a !== null && distM(a.lat, a.lon, spot.lat, spot.lon) <= a.accM + spot.accM) {
    // Not a position for the silence rule, but a moment it can act at: what was due by now is done now, so a burst ends
    // on time while such positions come even when the platform's alarm is late (section 8.3).
    const due = silenceDue(state, current, policy)
    return due !== null && input.elapsedMs >= due ? silencePlan(state, input.elapsedMs, current, policy) : current
  }
  if (a !== null) state.bursts = 0
  state.coarseAnchor = { ...spot }
  state.quietSinceMs = input.elapsedMs
  state.lastInput = { ...input }
  state.burstFrom = { level: LEVEL_STATIONARY, request: requestFor(LEVEL_STATIONARY, null, null, policy) }
  state.burstAtMs = input.elapsedMs
  state.bursts += 1
  state.level = 0
  state.slowerSinceMs = null
  return requestFor(0, null, null, policy)
}

/**
 * The silence rule (alerts.md 4.7 rule 6), run when no position has come: the first call starts the clock. A slower
 * level wanted for 60 s by the last position is taken. At a level that is not already high accuracy, no position for
 * `silenceWaitMs` asks for high accuracy, level 0, for at most `planSilenceBurstMs`; if that finds nothing, the level
 * and request from before come back and the clock starts again. Level 0 held by a position, with no position for
 * `planSilenceBurstMs`, gives way to level 1 as a burst that found nothing would. A call later than the time named
 * (an alarm Android delivered late) acts at the time it is made. Returns the request now in force.
 */
export function silencePlan(state: PlanState, elapsedMs: number, current: RequestPlan, policy: Policy): RequestPlan {
  if (state.quietSinceMs === null) {
    state.quietSinceMs = elapsedMs
    return current
  }
  if (state.burstAtMs !== null) {
    if (elapsedMs - state.burstAtMs < policy.planSilenceBurstMs || state.burstFrom === null) return current
    const back = state.burstFrom
    state.level = back.level
    state.slowerSinceMs = null
    state.burstAtMs = null
    state.burstFrom = null
    state.quietSinceMs = elapsedMs
    return back.request
  }
  let request = current
  const input = state.lastInput
  if (state.slowerSinceMs !== null && input !== null && elapsedMs - state.slowerSinceMs >= policy.planSlowerHoldMs) {
    state.level = wantedLevel(input.nearestM, input.inside, input.stationary, policy)
    state.slowerSinceMs = null
    request = requestFor(state.level, input.nearestM, input.speedSmooth, policy)
  }
  if (state.level === 0 && elapsedMs - state.quietSinceMs >= policy.planSilenceBurstMs) {
    state.level = 1
    state.slowerSinceMs = null
    state.bursts += 1
    state.quietSinceMs = elapsedMs
    return requestFor(1, null, null, policy)
  }
  if (state.level !== 0 && elapsedMs - state.quietSinceMs >= silenceWaitMs(request, state.bursts, policy)) {
    state.burstFrom = { level: state.level, request }
    state.burstAtMs = elapsedMs
    state.bursts += 1
    state.level = 0
    state.slowerSinceMs = null
    request = requestFor(0, null, null, policy)
  }
  return request
}
