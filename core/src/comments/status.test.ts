import { describe, expect, it } from 'vitest'
import { AGREEMENT_PREF } from '../photos/agreement'
import { MemoryPrefs } from '../ports/fakes'
import { reasonWords } from '../reports/display'
import { hasText, t } from '../text/text'
import {
  COMMENT_AGREEMENT_PREF,
  agreeToComments,
  agreeToPhotos,
  changeCreditName,
  creditNamePrefill,
  makeCommentAgreement,
  needsCommentAgreement,
  readCreditName,
} from './agreement'
import { COMMENT_AGREEMENT_VERSION } from './record'
import {
  COMMENT_LOCAL_STATES,
  COMMENT_REASONS,
  COMMENT_SERVER_STATES,
  commentFirstLine,
  commentReasonWords,
  commentRemoveBody,
  commentStatus,
  type CommentStatusRow,
} from './status'

/** The account signed in (its syncId): every agreement is that account's (review 4, A2). */
const A = 'sync-a'
const err = (o: Record<string, unknown>): string => JSON.stringify({ at: 1, ...o })
function row(o: Partial<CommentStatusRow> = {}): CommentStatusRow {
  return { state: 'sent', serverState: null, reason: null, lastError: null, credit: 'Jo Bloggs', ...o }
}
const said = (w: { key: string; params: Record<string, string | number> } | null): string | null => (w === null ? null : t(w.key as never, w.params))

describe('the words of a person\'s own comment (comments.md 2.6, 2.8, 2.9; ux.md S-08 comment.*, S-27 comment_add.*)', () => {
  it('CU-COMMENT-02 every local state and every server state has its word and line; one being removed, or removed on the server, has none [REQ-22]', () => {
    const seen = new Map<string, string>()
    for (const state of COMMENT_LOCAL_STATES) {
      const v = commentStatus(row({ state }))
      if (state === 'removing') {
        expect(v).toBeNull()
        continue
      }
      seen.set(state, v!.shown)
      expect(hasText(v!.word.key), state).toBe(true)
    }
    expect(Object.fromEntries(seen)).toEqual({ queued: 'waiting', sending: 'sending', sent: 'pending', failed: 'failed' })
    for (const serverState of COMMENT_SERVER_STATES) {
      const v = commentStatus(row({ serverState, reason: 'advert' }))
      if (serverState === 'removed') {
        expect(v).toBeNull()
        continue
      }
      expect(v!.shown, serverState).toBe(serverState)
      expect(v!.word.key).toBe(`comment.state.${serverState}`)
      expect(v!.explain!.key).toBe(`comment.explain.${serverState}`)
      expect(hasText(v!.explain!.key)).toBe(true)
    }
    expect(said(commentStatus(row({ serverState: 'accepted' }))!.explain)).toBe(t('comment.explain.accepted', { name: 'Jo Bloggs' }))
    // shown before it is checked (decision I-92)
    expect(commentStatus(row({ serverState: 'shown' }))).toMatchObject({ shown: 'shown', word: { key: 'comment.state.shown' } })
    expect(said(commentStatus(row({ serverState: 'shown' }))!.explain)).toBe(t('comment.explain.shown', { name: 'Jo Bloggs' }))
    expect(said(commentStatus(row({ serverState: 'rejected', reason: 'personal' }))!.explain)).toBe(t('comment.explain.rejected', { reason: t('comment.reason.personal') }))
    expect(commentStatus(row({ state: 'queued' }))!.explain!.key).toBe('comment.explain.waiting')
    expect(commentStatus(row({ state: 'sending' }))!.explain).toBeNull()
  })

  it('CU-COMMENT-02 every reviewer\'s reason has words, an unknown one reads as the rules; waits and failures say why, and an outdated agreement offers Send again [REQ-22]', () => {
    for (const r of COMMENT_REASONS) expect(hasText(`comment.reason.${r}`), r).toBe(true)
    expect(commentReasonWords('something_new')).toBe(t('comment.reason.rules'))
    expect(commentReasonWords(null)).toBe(t('comment.reason.rules'))
    const q = (o: Record<string, unknown>) => commentStatus(row({ state: 'queued', lastError: err(o) }))!
    expect(q({ code: 'timeout' }).explain!.key).toBe('comment.explain.waiting')
    expect(q({ code: 'rate_limited', status: 429 }).explain!.key).toBe('comment_add.limit.day')
    expect(q({ code: 'comment_limit', status: 409, reason: 'pending' }).explain!.key).toBe('comment_add.limit.pending')
    const f = (o: Record<string, unknown>) => commentStatus(row({ state: 'failed', lastError: err(o) }))!
    expect(f({ code: 'comment_limit', reason: 'per_place' }).explain!.key).toBe('comment_add.limit.per_place')
    expect(f({ code: 'comment_limit', reason: 'total' }).explain!.key).toBe('comment_add.limit.total')
    expect(f({ code: 'comment_exists' }).explain!.key).toBe('comment_add.err.exists')
    expect(f({ code: 'agreement_outdated' })).toMatchObject({ explain: { key: 'comment_agree.changed' }, action: 'send_again' })
    expect(f({ code: 'comment_exists' }).action).toBeNull()
    expect(said(f({ code: 'invalid', reason: 'too_many_lines', field: 'text' }).explain)).toBe(t('comment.explain.failed', { reason: reasonWords('too_many_lines') }))
    expect(said(f({ code: 'id_conflict' }).explain)).toBe(t('comment.explain.failed', { reason: reasonWords(undefined) }))
    expect(commentStatus(row({ state: 'failed' }))!.explain).toBeNull()
  })

  it('CU-COMMENT-02 Remove asks with the body for its state; the list\'s row shows the first line, at most 80 characters [REQ-22]', () => {
    expect(commentRemoveBody({ state: 'queued', attempts: 0 })).toBe('comment.remove_unsent')
    expect(commentRemoveBody({ state: 'failed', attempts: 3 })).toBe('comment.remove_unsent')
    expect(commentRemoveBody({ state: 'queued', attempts: 1 })).toBe('comment.remove_sent')
    expect(commentRemoveBody({ state: 'sent', attempts: 1 })).toBe('comment.remove_sent')
    expect(commentFirstLine('Short and sweet.')).toBe('Short and sweet.')
    expect(commentFirstLine('First line.\nSecond line.')).toBe('First line.…')
    expect(commentFirstLine('First line.\n\n')).toBe('First line.')
    expect(commentFirstLine('x'.repeat(81))).toBe(`${'x'.repeat(80)}…`)
    expect(commentFirstLine('😀'.repeat(80))).toBe('😀'.repeat(80))
  })
})

describe('the agreement for comments and the one credit name (comments.md 2.3, decision I-49)', () => {
  it('CU-COMMENT-02 needsCommentAgreement: nothing kept, unreadable, an older version, no time or a refused name asks again; "I agree" records version, time and name [REQ-22][REQ-13]', () => {
    const ok = { version: COMMENT_AGREEMENT_VERSION, atMs: 5, name: 'Jo Bloggs', account: A }
    expect(needsCommentAgreement(ok, A)).toBe(false)
    for (const bad of [null, 'yes', [], { ...ok, version: 0 }, { ...ok, version: 1.5 }, { ...ok, atMs: 0 }, { ...ok, name: undefined }, { ...ok, name: 'me@x.org' }, { ...ok, name: ' Jo ' }]) {
      expect(needsCommentAgreement(bad, A), JSON.stringify(bad)).toBe(true)
    }
    expect(needsCommentAgreement(ok, A, COMMENT_AGREEMENT_VERSION + 1)).toBe(true)
    expect(makeCommentAgreement('  Jo Bloggs ', 9, A)).toEqual({ ok: true, agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: 9, name: 'Jo Bloggs', account: A } })
    expect(makeCommentAgreement('J', 9, A)).toEqual({ ok: false, reason: 'bad_length' })
    expect(COMMENT_AGREEMENT_PREF).toBe('ir.comments.agreement')
  })

  it('CU-COMMENT-02 the name is prefilled from the photo agreement, written to both by "I agree" on either, and Account\'s change writes both [REQ-22][REQ-13]', async () => {
    const photo = { version: 1, atMs: 100, name: 'Rock Fan', account: A }
    // prefill: the photo agreement's name first, then the comment agreement's, else empty
    expect(creditNamePrefill(photo, null, A)).toBe('Rock Fan')
    expect(creditNamePrefill(null, { version: 1, atMs: 1, name: 'Jo Bloggs', account: A }, A)).toBe('Jo Bloggs')
    expect(creditNamePrefill({ name: 'bad@name', account: A }, null, A)).toBe('')
    expect(creditNamePrefill(null, null, A)).toBe('')

    // a person who sends photos: agreeing to comments keeps one name, written to both; the photo agreement keeps its version and time
    const prefs = new MemoryPrefs()
    await prefs.set(AGREEMENT_PREF, photo)
    expect(await readCreditName(prefs, A)).toBe('Rock Fan')
    expect(await agreeToComments(prefs, ' Rocky ', 200, A)).toEqual({ ok: true, agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: 200, name: 'Rocky', account: A } })
    expect(await prefs.get(COMMENT_AGREEMENT_PREF, null)).toEqual({ version: COMMENT_AGREEMENT_VERSION, atMs: 200, name: 'Rocky', account: A })
    expect(await prefs.get(AGREEMENT_PREF, null)).toEqual({ version: 1, atMs: 100, name: 'Rocky', account: A })
    // a refused name writes nothing
    expect(await agreeToComments(prefs, 'x', 300, A)).toEqual({ ok: false, reason: 'bad_length' })
    expect(await prefs.get(COMMENT_AGREEMENT_PREF, null)).toMatchObject({ atMs: 200 })
    // Account's row: both change, versions and times kept
    expect(await changeCreditName(prefs, 'Stone Waller', A)).toEqual({ ok: true, credit: 'Stone Waller', wrote: ['photos', 'comments'] })
    expect(await prefs.get(AGREEMENT_PREF, null)).toEqual({ version: 1, atMs: 100, name: 'Stone Waller', account: A })
    expect(await prefs.get(COMMENT_AGREEMENT_PREF, null)).toEqual({ version: COMMENT_AGREEMENT_VERSION, atMs: 200, name: 'Stone Waller', account: A })
    expect(await changeCreditName(prefs, 'me@example.org', A)).toEqual({ ok: false, reason: 'bad_format' })
    // the photo agreement agreed again (its version rose): the comment agreement's name follows
    expect(await agreeToPhotos(prefs, 'Wall Walker', 400, A)).toMatchObject({ ok: true, agreement: { name: 'Wall Walker', atMs: 400 } })
    expect(await prefs.get(COMMENT_AGREEMENT_PREF, null)).toMatchObject({ name: 'Wall Walker', atMs: 200 })

    // a person with comments only: no photo agreement is made by agreeing to comments, and Account's change writes the one there is
    const only = new MemoryPrefs()
    expect(await readCreditName(only, A)).toBeNull()
    expect(await changeCreditName(only, 'Jo Bloggs', A)).toEqual({ ok: false, reason: 'no_agreement' })
    await agreeToComments(only, 'Jo Bloggs', 10, A)
    expect(await only.get(AGREEMENT_PREF, null)).toBeNull()
    expect(await readCreditName(only, A)).toBe('Jo Bloggs')
    expect(await changeCreditName(only, 'Jo B', A)).toEqual({ ok: true, credit: 'Jo B', wrote: ['comments'] })
  })
})
