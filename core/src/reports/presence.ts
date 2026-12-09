// How "was the person at the place" is worked out on the phone (api.md 8.0.2, D-API-33). The phone sends the answer,
// never its coordinates (REQ-14): the result holds a band, and for at and near a rounded distance and accuracy.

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

/** `fix` is the latest fix taken within 120 s before Save, or null. */
export function derivePresence(fix: PresenceFix | null, place: PresencePlace, ctx: PresenceContext): Presence {
  const unknown: Presence = { band: 'unknown' }
  if (fix === null || ctx.permission !== 'granted' || !ctx.dayIsToday || fix.mock === true) return unknown
  const { lat, lon, accuracyM } = fix
  if (lat === null || lon === null || accuracyM === null) return unknown
  if (![lat, lon, accuracyM, fix.atMs].every(Number.isFinite)) return unknown
  if (ctx.nowMs - fix.atMs > FIX_MAX_AGE_MS) return unknown
  if (accuracyM > FIX_MAX_ACCURACY_M) return unknown

  const d = distanceMetres([place.lat, place.lon], [lat, lon])
  const limit = place.approximate ? AT_LIMIT_APPROX_M : AT_LIMIT_M
  let band: 'at' | 'near'
  if (d <= limit && accuracyM <= AT_MAX_ACCURACY_M) band = 'at'
  else if (d <= NEAR_LIMIT_M) band = 'near'
  else return { band: 'away' }
  return { band, distanceM: ceilTo(d, 25), accuracyM: Math.max(5, ceilTo(accuracyM, 5)) }
}
