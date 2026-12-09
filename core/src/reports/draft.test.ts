import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { allowedParts, buildNotificationReport, buildReport, draftIssues, emptyDraft, isDraftEmpty, setOutcome, type ReportDraft } from './draft'
import { newReportId, reportIdTime } from './id'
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
    expect(allowedParts('found')).toEqual(['presence', 'condition', 'needs', 'access', 'position', 'details', 'note'])
    expect(allowedParts('not_found')).toEqual(['presence', 'gone', 'access', 'details', 'note'])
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
