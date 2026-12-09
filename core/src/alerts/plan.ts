// The request plan (alerts.md 4.7): how often the phone is asked for a position, from how far the nearest place is.
import { roundHalfUp } from './geo'
import type { Policy } from './policy'
import type { RequestPlan } from './types'

type Level = 0 | 1 | 2 | 3 | 4

/** The stationary row, "S" in the design. */
export const LEVEL_STATIONARY = 4

export interface PlanState {
  level: Level
  /** Elapsed ms since a slower level than the current one has been wanted continuously; null when it is not wanted. */
  slowerSinceMs: number | null
}

/** Exploring starts at level 1. */
export function initialPlanState(): PlanState {
  return { level: 1, slowerSinceMs: null }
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
