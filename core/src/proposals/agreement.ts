// The agreement to the rules for places (new-places.md section 2 step 3 and section 6): asked for before the first proposal
// and again whenever its version rises, through the photo agreement's mechanism. "I agree" records the version and the
// moment on the phone (ir.places.agreement) and in every proposal's record. No name is asked: places carry no personal credit.

import { PLACE_AGREEMENT_VERSION } from './record'

/** The preference key the agreement is kept under. */
export const PLACE_AGREEMENT_PREF = 'ir.places.agreement'

export interface PlaceAgreement {
  version: number
  atMs: number
}

/** The record of "I agree" at `atMs`. */
export function makePlaceAgreement(atMs: number): PlaceAgreement {
  return { version: PLACE_AGREEMENT_VERSION, atMs }
}

/** True when the agreement must be shown before a proposal: nothing kept, something unreadable, an older version, no time. */
export function needsPlaceAgreement(stored: unknown, current: number = PLACE_AGREEMENT_VERSION): boolean {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return true
  const a = stored as Record<string, unknown>
  if (typeof a.version !== 'number' || !Number.isInteger(a.version) || a.version < current) return true
  return typeof a.atMs !== 'number' || !Number.isInteger(a.atMs) || a.atMs <= 0
}
