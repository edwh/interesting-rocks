// The merge rule for visited and wishlist rows (api.md D-API-20 to D-API-27), shared by the phone (applying pulled
// rows) and mirrored by the Go server (fixtures/reports/sync-cases.json). One row per (kind, placeId); a row is present
// or a remembered deletion; last writer wins by `at`, then by device id compared as bytes.

import type { SyncRejectReason } from '../api/errors'
import { dayNumber, utcDayNumber } from '../reports/days'
import { cleanText, codePointLength } from '../reports/text'

export interface Stamp {
  at: number
  device: string
}

/** Positive when a wins, negative when b wins, 0 when the stamps are equal. */
export function compareStamp(a: Stamp, b: Stamp): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1
  // ids are ASCII, so comparing UTF-16 code units is comparing bytes; localeCompare would not be.
  return a.device < b.device ? -1 : a.device > b.device ? 1 : 0
}

export type MergeResult = 'accepted' | 'noop' | 'lost'

/** What happens to a stored row (or none) when `incoming` arrives. Same stamp: nothing changes. */
export function mergeIncoming(stored: Stamp | null, incoming: Stamp): MergeResult {
  if (stored === null) return 'accepted'
  const c = compareStamp(incoming, stored)
  return c > 0 ? 'accepted' : c === 0 ? 'noop' : 'lost'
}

// ---- clock skew (D-API-26) ----

export const SKEW_THRESHOLD_MS = 5 * 60000

/** The ms to add to new `at` values: serverNow minus phone now when the phone is off by more than 5 minutes, else 0. */
export function skewCorrection(serverNowMs: number, localNowMs: number): number {
  const diff = serverNowMs - localNowMs
  return Math.abs(diff) > SKEW_THRESHOLD_MS ? diff : 0
}

export function stampAt(localNowMs: number, correctionMs: number): number {
  return localNowMs + correctionMs
}

// ---- row rules (api.md section 7), the same as the server's ----

const PLACE_ID = /^[a-z0-9][a-z0-9-]{0,79}$/
const LAYER_KEY = /^[a-z0-9-]{1,32}$/
const FUTURE_LIMIT_MS = 86400000
const EARLIEST_DAY = dayNumber('2000-01-01') as number

/** Why the server would reject a pushed row, or null. `nowMs` is the server's clock. */
export function validateSyncItem(item: unknown, nowMs: number): SyncRejectReason | null {
  const o = (item !== null && typeof item === 'object' ? item : {}) as Record<string, unknown>
  if (o.kind !== 'visited' && o.kind !== 'wishlist') return 'bad_kind'
  if (typeof o.placeId !== 'string' || !PLACE_ID.test(o.placeId)) return 'bad_place_id'
  if (typeof o.present !== 'boolean') return 'bad_kind'
  const present = o.present
  if ((present || o.layer !== undefined) && (typeof o.layer !== 'string' || !LAYER_KEY.test(o.layer))) return 'bad_layer'
  if (present || o.day !== undefined) {
    const dn = typeof o.day === 'string' ? dayNumber(o.day) : null
    if (dn === null || dn < EARLIEST_DAY || dn > utcDayNumber(nowMs) + 1) return 'bad_day'
  }
  if (present || o.pos !== undefined) {
    const p = o.pos
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number') return 'bad_pos'
    if (p[0] < 49.8 || p[0] > 61 || p[1] < -10.7 || p[1] > 2) return 'bad_pos'
  }
  if (typeof o.at !== 'number' || !Number.isInteger(o.at) || o.at < 0) return 'bad_at'
  if (o.at > nowMs + FUTURE_LIMIT_MS) return 'at_in_future'
  if (present || o.name !== undefined) {
    if (typeof o.name !== 'string') return 'bad_name'
    const n = codePointLength(cleanText(o.name))
    if (n < 1 || n > 200) return 'bad_name'
  }
  return null
}
