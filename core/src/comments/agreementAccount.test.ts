// Review 4, A2 and P1: an agreement, and the name in it, belong to the account that made it. A record of another account, and a
// record with no account (every record made by versions up to 0.6.0), count as absent wherever they are read: the person is asked,
// with the name field empty, Account shows no name, and the name is carried from one agreement to the other only between records
// of the same account. Deleting the account removes its three records. Names here are made up.
import { describe, expect, it } from 'vitest'
import { AGREEMENT_PREF, PHOTO_AGREEMENT_VERSION, needsAgreement } from '../photos'
import { MemoryPrefs } from '../ports/fakes'
import { PLACE_AGREEMENT_PREF, PLACE_AGREEMENT_VERSION, makePlaceAgreement, needsPlaceAgreement } from '../proposals'
import {
  COMMENT_AGREEMENT_PREF,
  agreeToComments,
  agreeToPhotos,
  changeCreditName,
  creditNamePrefill,
  forgetAgreements,
  keptName,
  needsCommentAgreement,
  readCreditName,
} from './agreement'
import { COMMENT_AGREEMENT_VERSION } from './record'

const A = 'sync-a'
const B = 'sync-b'
const photoOf = (account: string | undefined, name = 'Ann Example') => ({ version: PHOTO_AGREEMENT_VERSION, atMs: 100, name, ...(account === undefined ? {} : { account }) })
const commentOf = (account: string | undefined, name = 'Ann Example') => ({ version: COMMENT_AGREEMENT_VERSION, atMs: 200, name, ...(account === undefined ? {} : { account }) })
const placeOf = (account: string | undefined) => ({ version: PLACE_AGREEMENT_VERSION, atMs: 300, ...(account === undefined ? {} : { account }) })

describe('the agreements belong to the account that made them (review 4, A2 and P1)', () => {
  it('CU-PHOTO-13 a photo agreement of another account, or of none (0.6.0 and before), counts as absent: the next account is asked; nobody signed in is always asked [REQ-22][REQ-14]', () => {
    expect(needsAgreement(photoOf(A), A)).toBe(false)
    expect(needsAgreement(photoOf(A), B)).toBe(true)
    expect(needsAgreement(photoOf(undefined), A)).toBe(true)
    expect(needsAgreement(photoOf(''), A)).toBe(true)
    expect(needsAgreement(photoOf(A), null)).toBe(true)
  })

  it('CU-COMMENT-03 a comment agreement of another account, or of none, counts as absent; its name is neither prefilled, shown on the form, nor shown in Account [REQ-22][REQ-14]', async () => {
    expect(needsCommentAgreement(commentOf(A), A)).toBe(false)
    expect(needsCommentAgreement(commentOf(A), B)).toBe(true)
    expect(needsCommentAgreement(commentOf(undefined), A)).toBe(true)
    // the name field starts empty for the next person, and the form's "with your name" has nothing to show
    expect(creditNamePrefill(photoOf(A), commentOf(A), B)).toBe('')
    expect(creditNamePrefill(photoOf(undefined), commentOf(undefined), A)).toBe('')
    expect(creditNamePrefill(photoOf(A, 'Ann Example'), null, A)).toBe('Ann Example')
    expect(keptName(commentOf(A), B)).toBeNull()
    // Account: the first person's name is never shown to the second, nor a name of no account to anyone
    const prefs = new MemoryPrefs()
    await prefs.set(AGREEMENT_PREF, photoOf(A))
    await prefs.set(COMMENT_AGREEMENT_PREF, commentOf(A))
    expect(await readCreditName(prefs, A)).toBe('Ann Example')
    expect(await readCreditName(prefs, B)).toBeNull()
    expect(await readCreditName(prefs, null)).toBeNull()
    const old = new MemoryPrefs()
    await old.set(AGREEMENT_PREF, photoOf(undefined))
    expect(await readCreditName(old, A)).toBeNull()
  })

  it('CU-COMMENT-03 "I agree" records the account; the one name is carried to the other agreement only when that record is the same account\'s, and Account\'s Change never writes another account\'s record [REQ-22][REQ-14]', async () => {
    const prefs = new MemoryPrefs()
    await prefs.set(AGREEMENT_PREF, photoOf(A, 'Ann Example'))
    // B agrees to comments: B's record, with B's name; A's photo record keeps A's name
    expect(await agreeToComments(prefs, 'Bea Sample', 500, B)).toEqual({ ok: true, agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: 500, name: 'Bea Sample', account: B } })
    expect(await prefs.get(AGREEMENT_PREF, null)).toEqual(photoOf(A, 'Ann Example'))
    // B's Change writes B's comment record only
    expect(await changeCreditName(prefs, 'Bea S', B)).toEqual({ ok: true, credit: 'Bea S', wrote: ['comments'] })
    expect(await prefs.get(AGREEMENT_PREF, null)).toEqual(photoOf(A, 'Ann Example'))
    // B agrees to photos: both records are B's now, and B's name is carried between them
    await agreeToPhotos(prefs, 'Bea Sample', 600, B)
    expect(await prefs.get(AGREEMENT_PREF, null)).toEqual({ version: PHOTO_AGREEMENT_VERSION, atMs: 600, name: 'Bea Sample', account: B })
    expect(await prefs.get(COMMENT_AGREEMENT_PREF, null)).toEqual({ version: COMMENT_AGREEMENT_VERSION, atMs: 500, name: 'Bea Sample', account: B })
    // A, back on this phone, has no agreement any more and no name to change: asked again
    expect(await readCreditName(prefs, A)).toBeNull()
    expect(await changeCreditName(prefs, 'Ann E', A)).toEqual({ ok: false, reason: 'no_agreement' })
    // a record of no account is never written into
    const old = new MemoryPrefs()
    await old.set(COMMENT_AGREEMENT_PREF, commentOf(undefined))
    await agreeToPhotos(old, 'Bea Sample', 700, B)
    expect(await old.get(COMMENT_AGREEMENT_PREF, null)).toEqual(commentOf(undefined))
  })

  it('CU-PLACE-21 the agreement to the rules for places of another account, or of none, counts as absent; "I agree" records the account [REQ-23][REQ-14]', () => {
    expect(makePlaceAgreement(300, A)).toEqual(placeOf(A))
    expect(needsPlaceAgreement(placeOf(A), A)).toBe(false)
    expect(needsPlaceAgreement(placeOf(A), B)).toBe(true)
    expect(needsPlaceAgreement(placeOf(undefined), A)).toBe(true)
    expect(needsPlaceAgreement(placeOf(A), null)).toBe(true)
  })

  it('CU-COMMENT-04 deleting the account removes its three agreements from the phone and leaves another account\'s [REQ-22][REQ-14]', async () => {
    const prefs = new MemoryPrefs()
    await prefs.set(AGREEMENT_PREF, photoOf(A))
    await prefs.set(COMMENT_AGREEMENT_PREF, commentOf(A))
    await prefs.set(PLACE_AGREEMENT_PREF, placeOf(A))
    expect(await forgetAgreements(prefs, A)).toEqual([AGREEMENT_PREF, COMMENT_AGREEMENT_PREF, PLACE_AGREEMENT_PREF])
    for (const k of [AGREEMENT_PREF, COMMENT_AGREEMENT_PREF, PLACE_AGREEMENT_PREF]) expect(await prefs.get(k, null), k).toBeNull()
    await prefs.set(AGREEMENT_PREF, photoOf(B))
    expect(await forgetAgreements(prefs, A)).toEqual([])
    expect(await prefs.get(AGREEMENT_PREF, null)).toEqual(photoOf(B))
  })
})
