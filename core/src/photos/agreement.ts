// The photo agreement (photos.md section 2 step 2 and section 8): asked for before the first photo and again whenever its
// version rises; "I agree" records the version, the moment and the name to be credited with, on the phone
// (ir.photos.agreement) and in every photo's record.
//
// An agreement, and the name in it, belong to the account that made it (review 4, A2 and P1): the record carries that
// account's syncId, and a record of another account, or one with no account (every record made by versions up to 0.6.0),
// counts as absent wherever it is read: when asking, prefilling, queueing and showing. The check is made at the moment of
// use, never by clearing at sign-in or sign-out, so an app stopped at any moment cannot leave another person's record in
// force. The same holds for the agreements to the rules for comments and for places.

import { checkCredit } from './credit'
import { PHOTO_AGREEMENT_VERSION } from './record'

/** The preference key the agreement is kept under. */
export const AGREEMENT_PREF = 'ir.photos.agreement'

export interface PhotoAgreement {
  version: number
  atMs: number
  /** The name to be credited with, already checked. */
  name: string
  /** The syncId of the account that agreed. */
  account: string
}

/**
 * The kept record of an agreement when it is `account`'s own; null when it is another account's, has no account, is not a
 * record at all, or nobody is signed in (`account` null). Every reader of the three agreements goes through this.
 */
export function ownAgreement(stored: unknown, account: string | null): Record<string, unknown> | null {
  if (account === null || account === '') return null
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return null
  const a = stored as Record<string, unknown>
  return a.account === account ? a : null
}

/** Makes the record of "I agree" at `atMs` by `account`, or says why the typed name cannot be used. */
export function makeAgreement(rawName: string, atMs: number, account: string): { ok: true; agreement: PhotoAgreement } | { ok: false; reason: 'bad_length' | 'bad_format' } {
  const c = checkCredit(rawName)
  if (!c.ok) return c
  return { ok: true, agreement: { version: PHOTO_AGREEMENT_VERSION, atMs, name: c.credit, account } }
}

/**
 * True when the agreement screen must be shown before a photo by `account`: nobody signed in, nothing kept, a record of
 * another account or of none, something unreadable, an older version than `current`, no time, or a name the rules now refuse.
 */
export function needsAgreement(stored: unknown, account: string | null, current: number = PHOTO_AGREEMENT_VERSION): boolean {
  const a = ownAgreement(stored, account)
  if (a === null) return true
  if (typeof a.version !== 'number' || !Number.isInteger(a.version) || a.version < current) return true
  if (typeof a.atMs !== 'number' || !Number.isInteger(a.atMs) || a.atMs <= 0) return true
  if (typeof a.name !== 'string') return true
  const c = checkCredit(a.name)
  return !c.ok || c.credit !== a.name
}
