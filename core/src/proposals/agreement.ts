// The agreement to the rules for places (new-places.md section 2 step 3 and section 6): asked for before the first proposal
// and again whenever its version rises, through the photo agreement's mechanism. "I agree" records the version and the
// moment on the phone (ir.places.agreement) and in every proposal's record. No name is asked: places carry no personal credit.
// Like the photo agreement it belongs to the account that made it (photos/agreement.ts ownAgreement): a record of another
// account, or one with no account, counts as absent.

import { ownAgreement } from '../photos/agreement'
import { PLACE_AGREEMENT_VERSION } from './record'

/** The preference key the agreement is kept under. */
export const PLACE_AGREEMENT_PREF = 'ir.places.agreement'

export interface PlaceAgreement {
  version: number
  atMs: number
  /** The syncId of the account that agreed. */
  account: string
}

/** The record of "I agree" at `atMs` by `account`. */
export function makePlaceAgreement(atMs: number, account: string): PlaceAgreement {
  return { version: PLACE_AGREEMENT_VERSION, atMs, account }
}

/**
 * True when the agreement must be shown before a proposal by `account`: nobody signed in, nothing kept, a record of another
 * account or of none, something unreadable, an older version, no time.
 */
export function needsPlaceAgreement(stored: unknown, account: string | null, current: number = PLACE_AGREEMENT_VERSION): boolean {
  const a = ownAgreement(stored, account)
  if (a === null) return true
  if (typeof a.version !== 'number' || !Number.isInteger(a.version) || a.version < current) return true
  return typeof a.atMs !== 'number' || !Number.isInteger(a.atMs) || a.atMs <= 0
}
