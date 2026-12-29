import { describe, expect, it } from 'vitest'
import { t } from '../text/text'
import { PHOTO_AGREEMENT_VERSION } from './record'
import { makeAgreement, needsAgreement } from './agreement'
import { checkCredit } from './credit'
import { photoStatus, PHOTO_LOCAL_STATES, PHOTO_SERVER_STATES } from './status'

const err = (code: string, more: Record<string, unknown> = {}) => JSON.stringify({ code, at: 1, ...more })
const row = (state: string, over: Partial<{ serverState: string | null; reason: string | null; lastError: string | null }> = {}) => ({
  state,
  serverState: null,
  reason: null,
  lastError: null,
  ...over,
})

describe('what a person is told about their own photo (photos.md section 2 step 7)', () => {
  it('CU-PHOTO-03 every local state and every server state has its status word; removed ones are not shown [REQ-22]', () => {
    expect(PHOTO_LOCAL_STATES).toEqual(['waiting', 'sending', 'sent', 'failed', 'removing', 'removed'])
    expect(PHOTO_SERVER_STATES).toEqual(['pending', 'shown', 'accepted', 'rejected', 'removed', 'taken_down', 'expired'])
    expect(photoStatus(row('waiting'))).toEqual({ shown: 'waiting', word: { key: 'photo.state.waiting', params: {} }, explain: { key: 'photo.explain.waiting', params: {} } })
    expect(photoStatus(row('sending'), { percent: 41.6 })).toMatchObject({ shown: 'sending', word: { key: 'photo.state.sending', params: { percent: 41 } } })
    expect(photoStatus(row('sending'))).toMatchObject({ word: { params: { percent: 0 } } })
    expect(photoStatus(row('sending'), { percent: 140 })).toMatchObject({ word: { params: { percent: 100 } } })
    expect(photoStatus(row('failed', { lastError: err('id_conflict', { status: 409 }) }))).toMatchObject({ shown: 'failed', word: { key: 'photo.state.failed' } })
    // sent: the server's state decides; not yet known is waiting to be checked
    expect(photoStatus(row('sent'))).toMatchObject({ shown: 'pending', word: { key: 'photo.state.pending' }, explain: { key: 'photo.explain.pending' } })
    expect(photoStatus(row('sent', { serverState: 'pending' }))).toMatchObject({ shown: 'pending' })
    expect(photoStatus(row('sent', { serverState: 'accepted' }), { credit: 'Jo Bloggs' })).toEqual({
      shown: 'accepted',
      word: { key: 'photo.state.accepted', params: {} },
      explain: { key: 'photo.explain.accepted', params: { name: 'Jo Bloggs' } },
    })
    // shown before it is checked (decision I-92)
    expect(photoStatus(row('sent', { serverState: 'shown' }), { credit: 'Jo Bloggs' })).toEqual({
      shown: 'shown',
      word: { key: 'photo.state.shown', params: {} },
      explain: { key: 'photo.explain.shown', params: { name: 'Jo Bloggs' } },
    })
    expect(photoStatus(row('sent', { serverState: 'expired' }))).toMatchObject({ shown: 'expired', word: { key: 'photo.state.expired' } })
    expect(photoStatus(row('sent', { serverState: 'taken_down' }))).toMatchObject({ shown: 'taken_down', word: { key: 'photo.state.taken_down' } })
    for (const s of ['removing', 'removed']) expect(photoStatus(row(s)), s).toBeNull()
    expect(photoStatus(row('sent', { serverState: 'removed' }))).toBeNull()
    // every word exists in the catalogue
    for (const s of PHOTO_LOCAL_STATES) for (const ss of [null, ...PHOTO_SERVER_STATES]) {
      const v = photoStatus(row(s, { serverState: ss, reason: 'blurry' }), { credit: 'Jo' })
      if (v === null) continue
      expect(t(v.word.key, v.word.params), `${s}/${ss}`).not.toMatch(/\{|\}/)
      if (v.explain) expect(t(v.explain.key, v.explain.params), `${s}/${ss}`).not.toMatch(/\{|\}/)
    }
  })

  it('CU-PHOTO-03 a rejected photo says why in the reason\'s own words; a limit or a refusal explains itself [REQ-22]', () => {
    for (const code of ['blurry', 'other_place', 'people', 'private', 'rules', 'copy', 'duplicate']) {
      const v = photoStatus(row('sent', { serverState: 'rejected', reason: code }))
      expect(v?.explain, code).toEqual({ key: 'photo.explain.rejected', params: { reason: t(`photo.reason.${code}` as 'photo.reason.blurry') } })
    }
    // an unknown reason falls back to the rules
    expect(photoStatus(row('sent', { serverState: 'rejected', reason: 'new_reason' }))?.explain?.params).toEqual({ reason: t('photo.reason.rules') })
    // kept and sent later: the day's limit, the server's space, too many waiting to be checked
    expect(photoStatus(row('waiting', { lastError: err('rate_limited', { status: 429 }) }))?.explain?.key).toBe('photo.limit.day')
    expect(photoStatus(row('waiting', { lastError: err('photos_full', { status: 503 }) }))?.explain?.key).toBe('photo.limit.server')
    expect(photoStatus(row('waiting', { lastError: err('photo_limit', { status: 409, reason: 'pending' }) }))?.explain?.key).toBe('photo.limit.pending')
    // failed for good
    expect(photoStatus(row('failed', { lastError: err('photo_limit', { status: 409, reason: 'total' }) }))?.explain?.key).toBe('photo.limit.total')
    expect(photoStatus(row('failed', { lastError: err('photo_limit', { status: 409, reason: 'per_visit' }) }))?.explain?.key).toBe('log.photo.max')
    expect(photoStatus(row('failed', { lastError: err('agreement_outdated', { status: 422 }) }))?.explain?.key).toBe('photo_agree.changed')
    for (const code of ['bad_image', 'too_large', 'bad_content_type']) expect(photoStatus(row('failed', { lastError: err(code) }))?.explain?.key, code).toBe('photo.bad_format')
    for (const code of ['local_missing', 'local_corrupt']) expect(photoStatus(row('failed', { lastError: err(code) }))?.explain?.key, code).toBe('photo.explain.missing')
    for (const code of ['id_conflict', 'invalid', 'bad_request']) expect(photoStatus(row('failed', { lastError: err(code, { status: 409 }) }))?.explain?.key, code).toBe('photo.explain.refused')
  })

  it('CU-PHOTO-03 the agreement is asked for before the first photo and again when its version rises; it records version, time and name [REQ-22]', () => {
    expect(PHOTO_AGREEMENT_VERSION).toBe(2) // version 2: shown at once, checked afterwards (decision I-92)
    expect(needsAgreement(null, 'sync-a')).toBe(true)
    expect(needsAgreement(undefined, 'sync-a')).toBe(true)
    expect(needsAgreement('yes', 'sync-a')).toBe(true)
    const a = makeAgreement(' Jo Bloggs ', 1796727000000, 'sync-a')
    expect(a).toEqual({ ok: true, agreement: { version: PHOTO_AGREEMENT_VERSION, atMs: 1796727000000, name: 'Jo Bloggs', account: 'sync-a' } })
    if (!a.ok) return
    expect(needsAgreement(a.agreement, 'sync-a')).toBe(false)
    expect(needsAgreement({ ...a.agreement, version: PHOTO_AGREEMENT_VERSION - 1 }, 'sync-a')).toBe(true)
    expect(needsAgreement(a.agreement, 'sync-a', PHOTO_AGREEMENT_VERSION + 1)).toBe(true) // the rules changed: ask again
    expect(needsAgreement({ ...a.agreement, name: 'x' }, 'sync-a')).toBe(true) // a name the rules refuse: ask again
    expect(needsAgreement({ version: 1, name: 'Jo Bloggs', account: 'sync-a' }, 'sync-a')).toBe(true) // no time
    expect(makeAgreement('jo@example.org', 1, 'sync-a')).toEqual({ ok: false, reason: 'bad_format' })
  })

  it('CU-PHOTO-03 the credit name: 2 to 40 letters, digits, spaces and . - \', no email and no web address [REQ-22]', () => {
    for (const ok of ['Jo', 'Jo Bloggs', "Anne-Marie O'Neill", 'J. R. Smith', 'Zoë Ångström', 'Rocks 4 ever', 'Ōkubo Tarō', 'Siân Lloyd', 'Anne-Marie O’Neill']) {
      expect(checkCredit(ok), ok).toEqual({ ok: true, credit: ok.normalize('NFC') })
    }
    expect(checkCredit('  Jo Bloggs\t')).toEqual({ ok: true, credit: 'Jo Bloggs' })
    expect(checkCredit('Zoé')).toEqual({ ok: true, credit: 'Zoé' }) // NFC first
    for (const [bad, reason] of [
      ['J', 'bad_length'],
      ['   ', 'bad_length'],
      ['a'.repeat(41), 'bad_length'],
      ['jo@example.org', 'bad_format'],
      ['https://jo.example', 'bad_format'],
      ['www.jo.example/me', 'bad_format'],
      ['Jo_Bloggs', 'bad_format'],
      ['Jo\nBloggs', 'bad_format'],
      ['Jo 😀', 'bad_format'],
    ] as const) {
      expect(checkCredit(bad), bad).toEqual({ ok: false, reason })
    }
    expect(t('photo_agree.name_bad')).toMatch(/2 to 40/)
  })
})
