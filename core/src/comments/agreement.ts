// The agreement to the rules for comments (comments.md section 2.3, decision I-49): asked for before the first comment and
// again whenever its version rises, through the photo agreement's mechanism. "I agree" records the version, the moment and
// the name to be credited with on the phone (ir.comments.agreement) and in every comment's record.
//
// One name for both: the name a person's photos and comments are credited with is one name. The comment agreement is
// prefilled from the photo agreement's name when there is one (and the photo agreement from this one), "I agree" on either
// writes the name into the other when that record exists, and Account's row (account.credit_name, Change) writes both. The
// name is frozen per comment and per photo; a new name is used from then on. The async helpers here are what the screens
// call, so that no screen writes one agreement's name without the other's.

import { AGREEMENT_PREF, makeAgreement, type PhotoAgreement } from '../photos/agreement'
import { checkCredit } from '../photos/credit'
import type { Prefs } from '../ports/prefs'
import { COMMENT_AGREEMENT_VERSION } from './record'

/** The preference key the agreement is kept under. */
export const COMMENT_AGREEMENT_PREF = 'ir.comments.agreement'

export interface CommentAgreement {
  version: number
  atMs: number
  /** The name to be credited with, already checked. */
  name: string
}

/** Makes the record of "I agree" at `atMs`, or says why the typed name cannot be used. */
export function makeCommentAgreement(rawName: string, atMs: number): { ok: true; agreement: CommentAgreement } | { ok: false; reason: 'bad_length' | 'bad_format' } {
  const c = checkCredit(rawName)
  if (!c.ok) return c
  return { ok: true, agreement: { version: COMMENT_AGREEMENT_VERSION, atMs, name: c.credit } }
}

/**
 * True when the agreement must be shown before a comment: nothing kept, something unreadable, an older version than
 * `current`, no time, or a name the rules now refuse.
 */
export function needsCommentAgreement(stored: unknown, current: number = COMMENT_AGREEMENT_VERSION): boolean {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return true
  const a = stored as Record<string, unknown>
  if (typeof a.version !== 'number' || !Number.isInteger(a.version) || a.version < current) return true
  if (typeof a.atMs !== 'number' || !Number.isInteger(a.atMs) || a.atMs <= 0) return true
  if (typeof a.name !== 'string') return true
  const c = checkCredit(a.name)
  return !c.ok || c.credit !== a.name
}

/** The name kept in an agreement record of either kind, when it is one the credit rule accepts as it is; null otherwise. */
export function keptName(stored: unknown): string | null {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return null
  const name = (stored as { name?: unknown }).name
  if (typeof name !== 'string') return null
  const c = checkCredit(name)
  return c.ok && c.credit === name ? name : null
}

/**
 * The name either agreement field starts with (comments.md 2.3): the photo agreement's name when there is one, else the
 * comment agreement's, else empty (the field is then required). Both agreements prefill from this.
 */
export function creditNamePrefill(photoStored: unknown, commentStored: unknown): string {
  return keptName(photoStored) ?? keptName(commentStored) ?? ''
}

/**
 * The record with its name changed, its version and time kept; null when there is no record to change (nothing kept, or
 * something that is not an agreement: a new one is made only by "I agree").
 */
export function withCreditName<T extends { version: number; atMs: number; name: string }>(stored: unknown, name: string): T | null {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return null
  const a = stored as Record<string, unknown>
  if (typeof a.version !== 'number' || !Number.isInteger(a.version) || typeof a.atMs !== 'number' || !Number.isInteger(a.atMs)) return null
  return { version: a.version, atMs: a.atMs, name } as T
}

/**
 * "I agree" on the comment agreement: records ir.comments.agreement at `atMs` with the typed name, and writes the same name
 * into ir.photos.agreement when that record exists. Resolves with the new agreement, or why the name cannot be used (and
 * nothing is written).
 */
export async function agreeToComments(
  prefs: Pick<Prefs, 'get' | 'set'>,
  rawName: string,
  atMs: number,
): Promise<{ ok: true; agreement: CommentAgreement } | { ok: false; reason: 'bad_length' | 'bad_format' }> {
  const made = makeCommentAgreement(rawName, atMs)
  if (!made.ok) return made
  await prefs.set(COMMENT_AGREEMENT_PREF, made.agreement)
  const photo = withCreditName<PhotoAgreement>(await prefs.get<unknown>(AGREEMENT_PREF, null), made.agreement.name)
  if (photo !== null) await prefs.set(AGREEMENT_PREF, photo)
  return made
}

/**
 * "I agree" on the photo agreement, with the one name: records ir.photos.agreement as makeAgreement does, and writes the
 * same name into ir.comments.agreement when that record exists.
 */
export async function agreeToPhotos(
  prefs: Pick<Prefs, 'get' | 'set'>,
  rawName: string,
  atMs: number,
): Promise<{ ok: true; agreement: PhotoAgreement } | { ok: false; reason: 'bad_length' | 'bad_format' }> {
  const made = makeAgreement(rawName, atMs)
  if (!made.ok) return made
  await prefs.set(AGREEMENT_PREF, made.agreement)
  const comment = withCreditName<CommentAgreement>(await prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null), made.agreement.name)
  if (comment !== null) await prefs.set(COMMENT_AGREEMENT_PREF, comment)
  return made
}

/**
 * The name Account's row shows (account.credit_name): from whichever agreement is current, the photo one first; null when
 * the person has agreed to neither (the row is then not shown).
 */
export async function readCreditName(prefs: Pick<Prefs, 'get'>): Promise<string | null> {
  const photo = await prefs.get<unknown>(AGREEMENT_PREF, null)
  const comment = await prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null)
  const fromPhoto = keptName(photo)
  if (fromPhoto !== null && withCreditName(photo, fromPhoto) !== null) return fromPhoto
  const fromComment = keptName(comment)
  return fromComment !== null && withCreditName(comment, fromComment) !== null ? fromComment : null
}

/**
 * Account's row, Change then Done (account.credit_change): the new name goes into both agreements that exist, their
 * versions and times kept, so it is used for photos and comments sent from now on. Nothing is written when the name is
 * refused or when there is no agreement at all.
 */
export async function changeCreditName(
  prefs: Pick<Prefs, 'get' | 'set'>,
  rawName: string,
): Promise<{ ok: true; credit: string; wrote: ('photos' | 'comments')[] } | { ok: false; reason: 'bad_length' | 'bad_format' | 'no_agreement' }> {
  const c = checkCredit(rawName)
  if (!c.ok) return c
  const photo = withCreditName<PhotoAgreement>(await prefs.get<unknown>(AGREEMENT_PREF, null), c.credit)
  const comment = withCreditName<CommentAgreement>(await prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null), c.credit)
  if (photo === null && comment === null) return { ok: false, reason: 'no_agreement' }
  const wrote: ('photos' | 'comments')[] = []
  if (photo !== null) {
    await prefs.set(AGREEMENT_PREF, photo)
    wrote.push('photos')
  }
  if (comment !== null) {
    await prefs.set(COMMENT_AGREEMENT_PREF, comment)
    wrote.push('comments')
  }
  return { ok: true, credit: c.credit, wrote }
}
