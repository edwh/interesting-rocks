import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { allowedParts, buildNotificationReport, buildReport, draftIssues, draftOf, emptyDraft, fixWillSend, isDraftEmpty, reportFix, sameDraft, setOutcome, type ReportDraft } from './draft'
import { newReportId, reportIdTime } from './id'
import { derivePresence, type PresenceFix } from './presence'
import { validateReport } from './validate'

const NOW = 1796731200000
const place = { id: 'plaques-1201', layer: 'plaques', name: 'Blue plaque, Ada Lovelace', pos: [51.5073, -0.1276] as const }
const ctx = { id: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e01', place: { ...place, pos: [...place.pos] as [number, number] }, day: '2026-12-08', client: { app: '1.0.0', platform: 'android' as const } }

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

describe('report ids', () => {
  it('CU-DRAFT-01 a new id is a lower-case UUID version 7 carrying the time [REQ-08]', () => {
    const id = newReportId(NOW, seeded(1))
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(reportIdTime(id)).toBe(NOW)
  })

  it('CU-DRAFT-02 ids made later sort later, and two at the same moment differ [REQ-08]', () => {
    const r = seeded(7)
    const a = newReportId(NOW, r)
    const b = newReportId(NOW + 1, r)
    const c = newReportId(NOW, r)
    expect(a < b).toBe(true)
    expect(a).not.toBe(c)
  })

  it('CU-DRAFT-03 every id the generator makes passes the server rule [REQ-08]', () => {
    const r = seeded(99)
    for (let i = 0; i < 200; i++) {
      const rep = { ...readFixture<Record<string, unknown>>('reports/valid/minimal.json'), id: newReportId(NOW + i * 1000, r) }
      expect(validateReport(rep, { nowMs: NOW + 400 * 1000 }).ok, rep.id as string).toBe(true)
    }
  })
})

describe('the Log a visit draft', () => {
  const draft = (over: Partial<ReportDraft>): ReportDraft => ({ ...emptyDraft(), ...over })

  it('CU-DRAFT-10 each outcome allows the parts of the matrix and no others [REQ-08]', () => {
    expect(allowedParts('found')).toEqual(['presence', 'fix', 'condition', 'needs', 'access', 'position', 'details', 'note'])
    expect(allowedParts('not_found')).toEqual(['presence', 'fix', 'gone', 'access', 'details', 'note'])
    expect(allowedParts('not_looked')).toEqual(['presence', 'details', 'note'])
  })

  it('CU-DRAFT-11 changing the outcome drops the parts it does not allow and says which [REQ-08]', () => {
    const d = draft({
      outcome: 'found',
      condition: 'poor',
      needs: ['clean'],
      access: 'open',
      position: { lat: 51.5075, lon: -0.1276, method: 'map' },
      note: 'keep me',
    })
    const r = setOutcome(d, 'not_found')
    expect(r.draft.outcome).toBe('not_found')
    expect(r.dropped.sort()).toEqual(['condition', 'needs', 'position'])
    expect(r.draft).toMatchObject({ access: 'open', note: 'keep me' })
    expect(r.draft.condition).toBeUndefined()
    expect(r.draft.needs).toEqual([])
    expect(r.draft.position).toBeUndefined()
    const r2 = setOutcome(r.draft, 'not_looked')
    expect(r2.dropped).toEqual(['access'])
  })

  it('CU-DRAFT-12 gone belongs to not_found only and is dropped elsewhere [REQ-08]', () => {
    const d = draft({ outcome: 'not_found', gone: true })
    expect(setOutcome(d, 'found').dropped).toEqual(['gone'])
    expect(setOutcome(d, 'found').draft.gone).toBe(false)
  })

  it('CU-DRAFT-13 a draft with nothing in it is empty and is not worth saving [REQ-08]', () => {
    expect(isDraftEmpty(emptyDraft())).toBe(true)
    expect(isDraftEmpty(draft({ outcome: 'found' }))).toBe(false)
    expect(isDraftEmpty(draft({ note: '   ' }))).toBe(true)
    expect(isDraftEmpty(draft({ note: 'x' }))).toBe(false)
  })

  it('CU-DRAFT-14 a visit that was not looked for needs a note or a detail, and an outcome is always needed [REQ-08]', () => {
    expect(draftIssues(emptyDraft(), place.pos)).toContain('no_outcome')
    expect(draftIssues(draft({ outcome: 'not_looked' }), place.pos)).toContain('not_looked_needs_text')
    expect(draftIssues(draft({ outcome: 'not_looked', note: 'passed by' }), place.pos)).toEqual([])
    expect(draftIssues(draft({ outcome: 'not_looked', details: [{ field: 'position', text: '' }] }), place.pos)).toEqual([])
    expect(draftIssues(draft({ outcome: 'found' }), place.pos)).toEqual([])
  })

  it('CU-DRAFT-15 a moved pin must be 5 m or more from the place and a GPS pin needs its accuracy [REQ-08]', () => {
    const near = draft({ outcome: 'found', position: { lat: 51.50732, lon: -0.1276, method: 'map' } })
    expect(draftIssues(near, place.pos)).toContain('position_not_moved')
    const gps = draft({ outcome: 'found', position: { lat: 51.50745, lon: -0.1276, method: 'gps' } })
    expect(draftIssues(gps, place.pos)).toContain('gps_position_needs_accuracy')
    const ok = draft({ outcome: 'found', position: { lat: 51.50745, lon: -0.1276, method: 'gps', accuracyM: 12 } })
    expect(draftIssues(ok, place.pos)).toEqual([])
    const far = draft({ outcome: 'found', position: { lat: 52.5, lon: -0.1276, method: 'map' } })
    expect(draftIssues(far, place.pos)).toContain('position_too_far')
  })

  it('CU-DRAFT-16 limits are told before saving: note length, lines, details count [REQ-08]', () => {
    expect(draftIssues(draft({ outcome: 'found', note: 'x'.repeat(501) }), place.pos)).toContain('note_too_long')
    expect(draftIssues(draft({ outcome: 'found', note: '1\n2\n3\n4\n5\n6\n7\n8\n9\n10' }), place.pos)).toContain('note_too_many_lines')
    const six = (['name', 'kind', 'year', 'artist', 'description', 'layer'] as const).map((f) => ({ field: f, text: 'a' }))
    expect(draftIssues(draft({ outcome: 'found', details: six }), place.pos)).toContain('too_many_details')
  })

  it('CU-DRAFT-20 a built report passes validation and carries only what was filled in [REQ-08]', () => {
    const d = draft({ outcome: 'found', condition: 'fair', needs: ['signage', 'clean'], note: '  Moss.  ', details: [{ field: 'name', text: ' Lovelace House ' }] })
    const r = buildReport(d, { ...ctx, presence: { band: 'at', distanceM: 25, accuracyM: 10 } }, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.report).toMatchObject({ v: 1, outcome: 'found', condition: 'fair', needs: ['clean', 'signage'], note: 'Moss.', details: [{ field: 'name', text: 'Lovelace House' }], presence: { band: 'at' } })
    expect(r.report.origin).toBeUndefined()
    expect(r.report.access).toBeUndefined()
    expect(r.report.position).toBeUndefined()
  })

  it('CU-DRAFT-21 blank notes, empty needs and empty details are left out [REQ-08]', () => {
    const r = buildReport(draft({ outcome: 'found', note: '   ', needs: [], details: [] }), ctx, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Object.keys(r.report).sort()).toEqual(['client', 'day', 'id', 'outcome', 'place', 'v'])
  })

  it('CU-DRAFT-22 gone becomes the value true only for not_found [REQ-08]', () => {
    const r = buildReport(draft({ outcome: 'not_found', gone: true }), ctx, NOW)
    expect(r.ok && r.report.gone).toBe(true)
    const s = buildReport(draft({ outcome: 'not_found', gone: false }), ctx, NOW)
    expect(s.ok && s.report.gone).toBeUndefined()
  })

  it('CU-DRAFT-23 a draft with no outcome does not build [REQ-08]', () => {
    const r = buildReport(emptyDraft(), ctx, NOW)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r).toMatchObject({ field: 'outcome', reason: 'missing' })
  })

  it('CU-DRAFT-24 the server rules still apply to a built report [REQ-08]', () => {
    const r = buildReport(draft({ outcome: 'found', position: { lat: 51.50732, lon: -0.1276, method: 'map' } }), ctx, NOW)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r).toMatchObject({ field: 'position', reason: 'move_too_small' })
  })

  it('CU-DRAFT-25 a notification report holds an outcome of found and nothing but presence [REQ-12]', () => {
    const r = buildNotificationReport({ ...ctx, presence: { band: 'at', distanceM: 50, accuracyM: 15 } }, NOW)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.report).toMatchObject({ origin: 'notification', outcome: 'found', presence: { band: 'at' } })
    const bare = buildNotificationReport(ctx, NOW)
    expect(bare.ok && Object.keys(bare.report).sort()).toEqual(['client', 'day', 'id', 'origin', 'outcome', 'place', 'v'])
  })
})

describe('where the phone was: the fix part (api.md 8.0.4, decision I-31)', () => {
  const draft = (over: Partial<ReportDraft>): ReportDraft => ({ ...emptyDraft(), ...over })
  const fresh = { lat: 51.507412345, lon: -0.127705, accuracyM: 7.2, atMs: NOW - 30_000 }
  const live = { nowMs: NOW, dayIsToday: true, permission: 'granted' as const }
  const fix = { lat: 51.50741, lon: -0.12771, accuracyM: 8 }

  it('CU-FIX-01 a fresh fix becomes lat and lon at five decimals and the accuracy rounded up to a whole metre [REQ-08][REQ-14]', () => {
    expect(reportFix(fresh, live)).toEqual({ lat: 51.50741, lon: -0.12771, accuracyM: 8 })
    expect(reportFix({ ...fresh, accuracyM: 100 }, live)).toEqual({ lat: 51.50741, lon: -0.12771, accuracyM: 100 })
    expect(reportFix({ ...fresh, accuracyM: 0 }, live)?.accuracyM).toBe(0)
  })

  it('CU-FIX-02 the freshness rule is the presence rule: no fix exactly when presence is unknown, for every presence case [REQ-14]', () => {
    interface Case { name: string; nowMs: number; dayIsToday: boolean; permission: 'granted' | 'approximate' | 'denied' | 'prompt'; fix: PresenceFix | null; place: { lat: number; lon: number; approximate: boolean } }
    const cases = readFixture<Case[]>('reports/presence-cases.json')
    for (const c of cases) {
      const ctx2 = { nowMs: c.nowMs, dayIsToday: c.dayIsToday, permission: c.permission }
      const unknown = derivePresence(c.fix, c.place, ctx2).band === 'unknown'
      expect(reportFix(c.fix, ctx2) === null, c.name).toBe(unknown)
    }
  })

  it('CU-FIX-03 no fix when it is stale, not today, not allowed, a mock, too rough, or not a number [REQ-14]', () => {
    expect(reportFix(null, live)).toBeNull()
    expect(reportFix({ ...fresh, atMs: NOW - 120_001 }, live)).toBeNull()
    expect(reportFix(fresh, { ...live, dayIsToday: false })).toBeNull()
    expect(reportFix(fresh, { ...live, permission: 'approximate' })).toBeNull()
    expect(reportFix({ ...fresh, mock: true }, live)).toBeNull()
    expect(reportFix({ ...fresh, accuracyM: 100.5 }, live)).toBeNull()
    expect(reportFix({ ...fresh, accuracyM: -1 }, live)).toBeNull()
    expect(reportFix({ ...fresh, lat: null }, live)).toBeNull()
  })

  it('CU-FIX-04 a found or not-found report carries the fix, and the built report passes the server rules [REQ-08][REQ-14]', () => {
    for (const outcome of ['found', 'not_found'] as const) {
      const r = buildReport(draft({ outcome }), { ...ctx, fix }, NOW)
      expect(r.ok, outcome).toBe(true)
      if (r.ok) expect(r.report.fix, outcome).toEqual(fix)
    }
  })

  it('CU-FIX-05 did not look never carries it, nor does a report whose person switched it off or that has no fix [REQ-14]', () => {
    const notLooked = buildReport(draft({ outcome: 'not_looked', note: 'passed by' }), { ...ctx, fix }, NOW)
    expect(notLooked.ok && notLooked.report.fix).toBeUndefined()
    const off = buildReport(draft({ outcome: 'found' }), { ...ctx, fix, sendFix: false }, NOW)
    expect(off.ok && off.report.fix).toBeUndefined()
    const none = buildReport(draft({ outcome: 'found' }), { ...ctx, fix: null }, NOW)
    expect(none.ok && none.report.fix).toBeUndefined()
    const on = buildReport(draft({ outcome: 'found' }), { ...ctx, fix, sendFix: true }, NOW)
    expect(on.ok && on.report.fix).toEqual(fix)
  })

  it('CU-FIX-06 fixWillSend says the same as buildReport for every outcome, switch and fix [REQ-14]', () => {
    for (const outcome of ['found', 'not_found', 'not_looked', null] as const) {
      for (const sendFix of [undefined, true, false]) {
        for (const f of [fix, null]) {
          const r = buildReport(draft({ outcome, note: 'x' }), { ...ctx, fix: f, sendFix }, NOW)
          const carried = r.ok && r.report.fix !== undefined
          expect(fixWillSend(outcome, f, sendFix), `${outcome} ${sendFix} ${f === null}`).toBe(carried)
        }
      }
    }
  })

  it('CU-FIX-07 a notification report never carries a fix [REQ-12][REQ-14]', () => {
    const r = buildNotificationReport({ ...ctx, fix }, NOW)
    expect(r.ok && r.report.fix).toBeUndefined()
  })
})

describe('a place with a very long name (review 2, SL-01)', () => {
  // The longest name in the data is a listed building of 358 characters; the server takes 200 (api.md 8.0).
  const long = `Church of St Mary ${'and its churchyard walls, gate piers, lych gate and the war memorial '.repeat(5)}`.trim()
  const astral = '𝔖'.repeat(250) // characters outside the basic plane: two UTF-16 units each, one code point
  const draft = (over: Partial<ReportDraft>): ReportDraft => ({ ...emptyDraft(), ...over })

  it('CU-DRAFT-26 a report on a place whose name is over 200 characters is built and passes the server rule, the name cut to its first 200 characters [REQ-08]', () => {
    expect(long.length).toBeGreaterThan(300)
    const r = buildReport(draft({ outcome: 'found' }), { ...ctx, place: { ...ctx.place, name: long } }, NOW)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.report.place.name).toBe(long.slice(0, 200).trimEnd())
    const n = buildNotificationReport({ ...ctx, place: { ...ctx.place, name: long } }, NOW)
    expect(n.ok).toBe(true)
  })

  it('CU-DRAFT-27 the cut counts characters, not UTF-16 units, and a name of exactly 200 is kept whole [REQ-08]', () => {
    const r = buildReport(draft({ outcome: 'found' }), { ...ctx, place: { ...ctx.place, name: astral } }, NOW)
    expect(r.ok).toBe(true)
    if (r.ok) expect([...r.report.place.name]).toHaveLength(200)
    const exact = 'x'.repeat(200)
    const e = buildReport(draft({ outcome: 'found' }), { ...ctx, place: { ...ctx.place, name: exact } }, NOW)
    expect(e.ok && e.report.place.name).toBe(exact)
  })
})

describe('a report read back to be changed ("Edit my visit", ux.md S-12b)', () => {
  const full: ReportDraft = {
    ...emptyDraft(), outcome: 'found', condition: 'poor', needs: ['vegetation', 'path'], access: 'limited',
    position: { lat: 51.508, lon: -0.1276, method: 'gps', accuracyM: 8 }, details: [{ field: 'name', text: 'It is spelt with one l.' }], note: 'Behind the hedge.',
  }

  it('CU-DRAFT-28 the draft of a report makes the same report again, and one of a bare find is bare [REQ-08]', () => {
    const r = buildReport(full, ctx, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const back = draftOf(r.report)
    const again = buildReport(back, ctx, NOW)
    expect(again.ok && again.report).toEqual(r.report)
    expect(sameDraft(back, full)).toBe(true)
    expect(draftOf({ outcome: 'found' })).toEqual({ ...emptyDraft(), outcome: 'found' })
    // its lists are its own: changing the draft leaves the report as it was sent
    back.needs.push('other')
    expect(r.report.needs).toHaveLength(2)
  })

  it('CU-DRAFT-29 two drafts are the same whatever the order things were ticked in and the spaces round the words; each part makes a difference [REQ-08]', () => {
    expect(sameDraft(full, { ...full, needs: ['path', 'vegetation'], note: ' Behind the hedge. ' })).toBe(true)
    const others: Partial<ReportDraft>[] = [
      { condition: 'fair' }, { condition: undefined }, { needs: ['path'] }, { access: undefined }, { gone: true }, { position: undefined },
      { position: { lat: 51.508, lon: -0.1277, method: 'gps', accuracyM: 8 } }, { details: [] }, { details: [{ field: 'name', text: 'Two of them.' }] }, { note: '' }, { outcome: 'not_found' },
    ]
    for (const o of others) expect(sameDraft(full, { ...full, ...o }), JSON.stringify(o)).toBe(false)
  })
})
