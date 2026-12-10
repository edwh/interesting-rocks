// The photo agreement (photos.md section 2 step 2 and section 8): asked for before the first photo and again whenever its
// version rises; "I agree" records the version, the moment and the name to be credited with, on the phone
// (ir.photos.agreement) and in every photo's record.

import { checkCredit } from './credit'
import { PHOTO_AGREEMENT_VERSION } from './record'

/** The preference key the agreement is kept under. */
export const AGREEMENT_PREF = 'ir.photos.agreement'

export interface PhotoAgreement {
  version: number
  atMs: number
  /** The name to be credited with, already checked. */
  name: string
}

/** Makes the record of "I agree" at `atMs`, or says why the typed name cannot be used. */
export function makeAgreement(rawName: string, atMs: number): { ok: true; agreement: PhotoAgreement } | { ok: false; reason: 'bad_length' | 'bad_format' } {
  const c = checkCredit(rawName)
  if (!c.ok) return c
  return { ok: true, agreement: { version: PHOTO_AGREEMENT_VERSION, atMs, name: c.credit } }
}

/**
 * True when the agreement screen must be shown before a photo: nothing kept, something unreadable, an older version than
 * `current`, no time, or a name the rules now refuse.
 */
export function needsAgreement(stored: unknown, current: number = PHOTO_AGREEMENT_VERSION): boolean {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return true
  const a = stored as Record<string, unknown>
  if (typeof a.version !== 'number' || !Number.isInteger(a.version) || a.version < current) return true
  if (typeof a.atMs !== 'number' || !Number.isInteger(a.atMs) || a.atMs <= 0) return true
  if (typeof a.name !== 'string') return true
  const c = checkCredit(a.name)
  return !c.ok || c.credit !== a.name
}
