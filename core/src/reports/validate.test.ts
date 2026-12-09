import { describe, expect, it } from 'vitest'
import { listFixtures, readFixture } from '../api/fixtures.testkit'
import { canonicalise, contentHash } from './canonical'
import { validateReport } from './validate'

const NOW_MS = 1796731200000 // 2026-12-08T12:00:00Z, the clock the fixtures assume

const validNames = listFixtures('reports/valid')
  .filter((f) => !f.endsWith('.canonical.json'))
  .map((f) => f.replace(/\.json$/, ''))
const invalidNames = listFixtures('reports/invalid').map((f) => f.replace(/\.json$/, ''))

describe('report validation against the golden fixtures', () => {
  it('CU-REPORT-01 the api.md fixture names are all present [REQ-08]', () => {
    for (const n of ['minimal', 'full', 'found-condition-needs', 'not-found-gone', 'position-gps', 'position-map', 'not-looked-note', 'notification', 'fix-found', 'fix-not-found', 'fix-edges']) {
      expect(validNames, n).toContain(n)
    }
    for (const n of [
      'outcome-missing', 'outcome-unknown', 'part-condition-with-not-found', 'part-gone-with-found', 'part-position-with-not-found',
      'part-needs-with-not-looked', 'gone-false', 'position-outside-box', 'move-too-small', 'move-too-far', 'gps-without-accuracy',
      'map-with-accuracy', 'note-too-long', 'note-control-char', 'needs-duplicate', 'needs-unknown', 'details-too-many',
      'details-empty-text', 'day-format', 'day-in-future', 'day-too-old', 'id-not-v7', 'id-time-in-future', 'version-unsupported',
      'presence-inconsistent', 'place-id-bad',
      'fix-with-not-looked', 'fix-with-notification', 'fix-lat-out-of-range', 'fix-lon-out-of-range', 'fix-accuracy-negative',
      'fix-accuracy-over-100', 'fix-accuracy-not-integer', 'fix-accuracy-missing', 'fix-lat-missing', 'fix-lat-string', 'fix-not-object', 'fix-null',
    ]) {
      expect(invalidNames, n).toContain(n)
    }
  })

  it('CU-REPORT-02 validateReport accepts every valid fixture [REQ-08]', () => {
    for (const name of validNames) {
      const r = validateReport(readFixture(`reports/valid/${name}.json`), { nowMs: NOW_MS })
      expect(r.ok, name + ' ' + JSON.stringify(r)).toBe(true)
    }
  })

  it('CU-REPORT-03 validateReport gives the expected error for every invalid fixture [REQ-08]', () => {
    for (const name of invalidNames) {
      const fx = readFixture<{ report: unknown; expect: { status: number; error: string; field: string; reason: string } }>(
        `reports/invalid/${name}.json`,
      )
      const r = validateReport(fx.report, { nowMs: NOW_MS })
      expect(r.ok, name).toBe(false)
      if (!r.ok) expect({ status: r.status, error: r.error, field: r.field, reason: r.reason }, name).toEqual(fx.expect)
    }
  })

  it('CU-REPORT-04 canonicalise and contentHash match every .canonical.json [REQ-08]', () => {
    for (const name of validNames) {
      const want = readFixture<{ canonical: string; sha256: string }>(`reports/valid/${name}.canonical.json`)
      const r = validateReport(readFixture(`reports/valid/${name}.json`), { nowMs: NOW_MS })
      if (!r.ok) throw new Error(name)
      const text = canonicalise(r.report)
      expect(text, name).toBe(want.canonical)
      expect(contentHash(text), name).toBe(want.sha256)
    }
  })

  it('CU-REPORT-05 every valid fixture has a canonical file and nothing else is in the folder [REQ-08]', () => {
    const files = listFixtures('reports/valid')
    for (const name of validNames) expect(files, name).toContain(`${name}.canonical.json`)
    expect(files.length).toBe(validNames.length * 2)
  })

  it('CU-REPORT-06 validating the canonical form again gives the same canonical form [REQ-08]', () => {
    for (const name of validNames) {
      const first = validateReport(readFixture(`reports/valid/${name}.json`), { nowMs: NOW_MS })
      if (!first.ok) throw new Error(name)
      const again = validateReport(JSON.parse(canonicalise(first.report)), { nowMs: NOW_MS })
      expect(again.ok && canonicalise(again.report), name).toBe(canonicalise(first.report))
    }
  })

  it('CU-REPORT-07 validation never reads a system clock: the same report is old or fresh by the injected time [REQ-08]', () => {
    const minimal = readFixture('reports/valid/minimal.json')
    expect(validateReport(minimal, { nowMs: NOW_MS }).ok).toBe(true)
    const later = validateReport(minimal, { nowMs: NOW_MS + 500 * 86400000 })
    expect(later.ok).toBe(false)
    const earlier = validateReport(minimal, { nowMs: NOW_MS - 30 * 86400000 })
    expect(earlier.ok).toBe(false)
  })
})
