import { describe, expect, it } from 'vitest'
import type { PartReview, Report, ReportPartStatus } from '../api/types'
import { reasonWords, reportSummary, reviewVerdict, shownStatus, type ShownStatus } from './display'

const parts = (...p: [string, PartReview][]): ReportPartStatus[] => p.map(([part, review]) => ({ part, review }))

describe('reviewVerdict: what the owner did with a sent report (ux.md S-13 rules)', () => {
  const cases: [string, ReportPartStatus[], 'sent' | 'checking' | 'accepted' | 'partly' | 'rejected'][] = [
    ['no parts at all', [], 'sent'],
    ['only parts nobody reviews', parts(['outcome', 'pending'], ['condition', 'pending'], ['needs', 'pending'], ['presence', 'pending']), 'sent'],
    ['only stale parts', parts(['note', 'stale'], ['position', 'stale']), 'sent'],
    ['one pending', parts(['note', 'pending']), 'checking'],
    ['pending among accepted', parts(['note', 'accepted'], ['position', 'pending']), 'checking'],
    ['pending beats rejected', parts(['note', 'rejected'], ['detail:0', 'pending']), 'checking'],
    ['every reviewable part accepted', parts(['note', 'accepted'], ['detail:0', 'accepted'], ['access', 'accepted']), 'accepted'],
    ['accepted and the rest rejected', parts(['note', 'accepted'], ['position', 'rejected']), 'partly'],
    ['accepted and the rest stale', parts(['note', 'accepted'], ['position', 'stale']), 'partly'],
    ['none accepted, one rejected', parts(['note', 'rejected'], ['position', 'stale']), 'rejected'],
    ['all rejected', parts(['note', 'rejected'], ['gone', 'rejected']), 'rejected'],
    ['unreviewed parts do not decide: accepted note, pending condition', parts(['note', 'accepted'], ['condition', 'pending']), 'accepted'],
  ]
  for (const [name, p, want] of cases) {
    it(`CU-REVIEW-01 ${name} gives ${want} [REQ-08]`, () => {
      expect(reviewVerdict(p)).toBe(want)
    })
  }
})

const row = (state: string, lastError: string | null = null) => ({ state, lastError })
const err = (code: string, extra: object = {}) => JSON.stringify({ code, at: 1, ...extra })

describe('shownStatus: the one status word a row shows (ux.md S-13)', () => {
  const ctx = (signedIn: boolean, configured: boolean) => ({ signedIn, configured })
  const active = (...p: [string, PartReview][]) => ({ status: 'active' as const, parts: parts(...p) })

  it('CU-REVIEW-02 a draft is a draft whatever else is true [REQ-08]', () => {
    for (const s of [true, false]) for (const c of [true, false]) expect(shownStatus(row('draft'), ctx(s, c))).toBe('draft')
  })

  it('CU-REVIEW-03 a queued report waits, and says what for: sign-in, a server address, or nothing but time [REQ-08]', () => {
    expect(shownStatus(row('queued'), ctx(true, true))).toBe('waiting')
    expect(shownStatus(row('queued'), ctx(false, true))).toBe('waiting_signin')
    expect(shownStatus(row('queued'), ctx(true, false))).toBe('waiting_server')
    expect(shownStatus(row('queued'), ctx(false, false))).toBe('waiting_server')
  })

  it('CU-REVIEW-04 a queued report the server said needs sign-in waits for sign-in even when the phone thinks it is signed in [REQ-08]', () => {
    expect(shownStatus(row('queued', err('not_signed_in')), ctx(true, true))).toBe('waiting_signin')
  })

  it('CU-REVIEW-05 an app that is too old is told so, whether the report is queued or failed [REQ-08]', () => {
    expect(shownStatus(row('queued', err('upgrade_required')), ctx(true, true))).toBe('update_needed')
    expect(shownStatus(row('failed', err('invalid', { reason: 'report_version_unsupported' })), ctx(true, true))).toBe('update_needed')
  })

  it('CU-REVIEW-06 sending, failed and withdrawn rows keep their own words [REQ-08]', () => {
    expect(shownStatus(row('sending'), ctx(true, true))).toBe('sending')
    expect(shownStatus(row('failed', err('invalid')), ctx(true, true))).toBe('failed')
    expect(shownStatus(row('withdrawn'), ctx(true, true))).toBe('withdrawn')
  })

  it('CU-REVIEW-07 a withdrawal the server has not heard yet already reads as withdrawn [REQ-08]', () => {
    expect(shownStatus(row('withdrawing'), ctx(true, true))).toBe('withdrawn')
  })

  it('CU-REVIEW-08 a sent report with no news from the server is just sent [REQ-08]', () => {
    expect(shownStatus(row('sent'), ctx(true, true))).toBe('sent')
    expect(shownStatus(row('sent'), ctx(true, true), null)).toBe('sent')
  })

  it('CU-REVIEW-09 a sent report takes its word from the review of its parts [REQ-08]', () => {
    const want: [ShownStatus, ReturnType<typeof active>][] = [
      ['sent', active()],
      ['checking', active(['note', 'pending'])],
      ['accepted', active(['note', 'accepted'])],
      ['partly', active(['note', 'accepted'], ['position', 'rejected'])],
      ['rejected', active(['note', 'rejected'])],
    ]
    for (const [status, server] of want) expect(shownStatus(row('sent'), ctx(true, true), server)).toBe(status)
  })

  it('CU-REVIEW-10 the server saying withdrawn beats every review state, and the person\'s sign-in state no longer matters once sent [REQ-08]', () => {
    expect(shownStatus(row('sent'), ctx(false, false), { status: 'withdrawn', parts: parts(['note', 'accepted']) })).toBe('withdrawn')
    expect(shownStatus(row('sent'), ctx(false, true), active(['note', 'accepted']))).toBe('accepted')
  })

  it('CU-REVIEW-11 every local state, sign-in and server combination gives some word and never throws [REQ-08]', () => {
    for (const state of ['draft', 'queued', 'sending', 'sent', 'failed', 'withdrawing', 'withdrawn', 'something_new']) {
      for (const s of [true, false]) for (const c of [true, false]) expect(shownStatus(row(state), ctx(s, c))).toBeTruthy()
    }
  })
})

const base: Report = {
  v: 1,
  id: '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f',
  place: { id: 'p-1', layer: 'plaques', name: 'Plaque', pos: [51.5, -0.1] },
  day: '2026-12-08',
  outcome: 'found',
  client: { app: '1.0.0', platform: 'android' },
}

describe('reportSummary: the one-line summary of what a report says (ux.md S-13)', () => {
  it('CU-REVIEW-20 the outcome alone [REQ-08]', () => {
    expect(reportSummary(base)).toBe('Found it')
    expect(reportSummary({ ...base, outcome: 'not_found' })).toBe('Could not find it')
    expect(reportSummary({ ...base, outcome: 'not_looked', note: 'x' })).toBe('Did not look · Note')
  })

  it('CU-REVIEW-21 the parts follow in a fixed order, joined by a middle dot [REQ-08]', () => {
    const r: Report = {
      ...base,
      condition: 'fair',
      needs: ['clean'],
      access: 'limited',
      position: { lat: 51.6, lon: -0.1, method: 'map' },
      details: [{ field: 'name', text: 'x' }],
      note: 'hello',
    }
    expect(reportSummary(r)).toBe('Found it · Condition: Fair · Needs attention · New position · Details wrong · Access: with conditions · Note')
  })

  it('CU-REVIEW-22 "gone" for a failed search, "position wrong" for a pin reported wrong without a new place [REQ-08]', () => {
    expect(reportSummary({ ...base, outcome: 'not_found', gone: true })).toBe('Could not find it · Gone')
    expect(reportSummary({ ...base, details: [{ field: 'position', text: '' }] })).toBe('Found it · Position wrong')
  })

  it('CU-REVIEW-23 a pin reported wrong and other details give both phrases [REQ-08]', () => {
    expect(reportSummary({ ...base, details: [{ field: 'position', text: '' }, { field: 'year', text: '1900' }] })).toBe('Found it · Position wrong · Details wrong')
  })

  it('CU-REVIEW-24 a report that is not valid enough to read says only what it can [REQ-08]', () => {
    expect(reportSummary({})).toBe('')
    expect(reportSummary({ outcome: 'bogus' as never })).toBe('')
  })

  it('CU-REVIEW-25 a report that carried the phone\'s position says so last; one without says nothing about it [REQ-08][REQ-14]', () => {
    const fix = { lat: 51.50741, lon: -0.12771, accuracyM: 8 }
    expect(reportSummary({ ...base, fix })).toBe('Found it · Your position sent')
    expect(reportSummary({ ...base, outcome: 'not_found', note: 'x', fix })).toBe('Could not find it · Note · Your position sent')
    expect(reportSummary({ ...base, note: 'x' })).toBe('Found it · Note')
  })
})

describe('reasonWords: why a report was refused, in plain words (ux.md S-24)', () => {
  it('CU-REVIEW-30 a known reason gets its own words, an unknown one the general words [REQ-08]', () => {
    expect(reasonWords('move_too_small')).toBe('the new position is the same spot the map has')
    expect(reasonWords('part_not_allowed')).toBe('a part does not fit what happened')
    expect(reasonWords('something_else')).toBe('the server could not accept it')
    expect(reasonWords(undefined)).toBe('the server could not accept it')
  })
})
