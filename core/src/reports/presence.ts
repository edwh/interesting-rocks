// How "was the person at the place" is worked out on the phone (api.md 8.0.2, D-API-33): the result holds a band, and for at
// and near a rounded distance and accuracy. Since decision I-31 a found or not-found report may also carry the fix itself
// (api.md 8.0.4); whether it may is decided by usableFix below, the same rule as presence.

import type { Presence } from '../api/types'
import { distanceMetres } from '../geo/distance'

export interface PresenceFix {
  lat: number | null
  lon: number | null
  accuracyM: number | null
  atMs: number
  /** The platform flags the fix as a mock location. */
  mock?: boolean
}
export interface PresencePlace {
  lat: number
  lon: number
  /** Marked approximate in the app database: the limit for "at" is 250 m, not 75 m. */
  approximate: boolean
}
export interface PresenceContext {
  /** The moment the person taps Save. */
  nowMs: number
  /** The report's day is the person's local today. */
  dayIsToday: boolean
  /** Position permission; only 'granted' counts. */
  permission: 'granted' | 'approximate' | 'denied' | 'prompt'
}

export const FIX_MAX_AGE_MS = 120000
export const FIX_MAX_ACCURACY_M = 100
export const AT_MAX_ACCURACY_M = 50
export const AT_LIMIT_M = 75
export const AT_LIMIT_APPROX_M = 250
export const NEAR_LIMIT_M = 500

/** Rounds up to the next multiple of step; never -0. */
const ceilTo = (x: number, step: number): number => Math.max(0, Math.ceil(x / step - 1e-9)) * step

/**
 * The fix the presence rule may use, or null (api.md 8.0.2 steps 1 and 2): fresh within 120 s, a visit dated today, permission
 * granted, not a mock, every number finite, accuracy 100 m or better. The same rule decides whether a report carries the fix
 * itself (decision I-31, `reportFix`), so the two can never disagree.
 */
export function usableFix(fix: PresenceFix | null, ctx: PresenceContext): { lat: number; lon: number; accuracyM: number } | null {
  if (fix === null || ctx.permission !== 'granted' || !ctx.dayIsToday || fix.mock === true) return null
  const { lat, lon, accuracyM } = fix
  if (lat === null || lon === null || accuracyM === null) return null
  if (![lat, lon, accuracyM, fix.atMs].every(Number.isFinite)) return null
  if (ctx.nowMs - fix.atMs > FIX_MAX_AGE_MS) return null
  if (accuracyM > FIX_MAX_ACCURACY_M) return null
  return { lat, lon, accuracyM }
}

/** `fix` is the latest fix taken within 120 s before Save, or null. */
export function derivePresence(fix: PresenceFix | null, place: PresencePlace, ctx: PresenceContext): Presence {
  const use = usableFix(fix, ctx)
  if (use === null) return { band: 'unknown' }
  const { lat, lon, accuracyM } = use

  const d = distanceMetres([place.lat, place.lon], [lat, lon])
  const limit = place.approximate ? AT_LIMIT_APPROX_M : AT_LIMIT_M
  let band: 'at' | 'near'
  if (d <= limit && accuracyM <= AT_MAX_ACCURACY_M) band = 'at'
  else if (d <= NEAR_LIMIT_M) band = 'near'
  else return { band: 'away' }
  return { band, distanceM: ceilTo(d, 25), accuracyM: Math.max(5, ceilTo(accuracyM, 5)) }
}
