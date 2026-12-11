import { afterEach, describe, expect, it } from 'vitest'
import distance from '../../fixtures/format/distance.json' with { type: 'json' }
import bearing from '../../fixtures/format/bearing.json' with { type: 'json' }
import number from '../../fixtures/format/number.json' with { type: 'json' }
import date from '../../fixtures/format/date.json' with { type: 'json' }
import near from '../../fixtures/format/near.json' with { type: 'json' }
import {
  NEAR_DEFAULT_INDEX,
  NEAR_STEPS,
  countWord,
  fmtAbout,
  fmtBearing,
  fmtDate,
  fmtDistance,
  fmtNearStep,
  fmtNumber,
  nearStepIndex,
  nearStepMetres,
  type DateStyle,
  type Units,
} from './index'

// Node reads TZ again whenever it is set, so a test can move the clock's zone; core has no Node types.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const savedTz = env['TZ']
afterEach(() => {
  if (savedTz === undefined) delete env['TZ']
  else env['TZ'] = savedTz
})

describe('format', () => {
  it('CU-FMT-01 fmtDistance matches every golden case in yards, miles, metres and kilometres [REQ-06]', () => {
    for (const c of distance.distance) expect([c.m, c.units, fmtDistance(c.m, c.units as Units)]).toEqual([c.m, c.units, c.text])
    expect(fmtDistance(Number.NaN, 'mi')).toBe('')
    expect(fmtDistance(Number.POSITIVE_INFINITY, 'km')).toBe('')
  })

  it('CU-FMT-02 fmtAbout gives right here under 15 m and rounds yards and metres to ten [REQ-06][REQ-12]', () => {
    for (const c of distance.phrase) expect([c.m, c.units, fmtAbout(c.m, c.units as Units)]).toEqual([c.m, c.units, c.text])
  })

  it('CU-FMT-03 fmtBearing gives the eight compass words for every golden case [REQ-06]', () => {
    for (const c of bearing.cases) expect([c.deg, fmtBearing(c.deg)]).toEqual([c.deg, c.text])
    expect(fmtBearing(Number.NaN)).toBe('')
  })

  it('CU-FMT-04 fmtNumber writes numbers the British way, with fixed decimals when asked [REQ-03]', () => {
    for (const c of number.number) {
      const got = 'digits' in c ? fmtNumber(c.n, c.digits) : fmtNumber(c.n)
      expect([c.n, got]).toEqual([c.n, c.text])
    }
  })

  it('CU-FMT-05 countWord gives One to Ten and digits otherwise [REQ-03]', () => {
    for (const c of number.countWord) expect([c.n, countWord(c.n)]).toEqual([c.n, c.text])
  })

  it('CU-FMT-06 fmtDate reads full and partial calendar dates in both styles [REQ-03]', () => {
    for (const c of date.cases)
      expect([c.value, c.style, fmtDate(c.value, c.style as DateStyle)]).toEqual([c.value, c.style, c.text])
  })

  it('CU-FMT-07 a calendar date is never moved by the time zone, an instant uses the local day (BUG-009) [REQ-03]', () => {
    env['TZ'] = 'America/New_York'
    expect(fmtDate('2026-12-05', 'short')).toBe('5 Dec 2026')
    expect(fmtDate('2026-12-05T03:00:00Z', 'short')).toBe('4 Dec 2026')
    env['TZ'] = 'Pacific/Auckland'
    expect(fmtDate('2026-12-05', 'long')).toBe('5 December 2026')
    expect(fmtDate('2026-12-05T12:30:00Z', 'long')).toBe('6 December 2026')
    expect(fmtDate(Date.UTC(2026, 11, 5, 12, 30), 'short')).toBe('6 Dec 2026')
    expect(fmtDate(new Date(2026, 0, 2, 0, 5), 'short')).toBe('2 Jan 2026')
    expect(fmtDate(new Date(Number.NaN), 'short')).toBe('')
  })

  it('CU-FMT-08 Places near steps, default and a bad saved index fall back (BUG-014) [REQ-04][REQ-06]', () => {
    expect([...NEAR_STEPS]).toEqual(near.steps)
    expect(NEAR_DEFAULT_INDEX).toBe(near.defaultIndex)
    for (const c of near.savedIndex) expect([c.saved, nearStepIndex(c.saved)]).toEqual([c.saved, c.index])
    for (const c of near.labels) {
      expect([c.index, c.units, fmtNearStep(c.index, c.units as Units)]).toEqual([c.index, c.units, c.text])
      expect(nearStepMetres(c.index, c.units as Units)).toBeCloseTo(c.metres, 6)
    }
  })

  it('CU-FMT-09 every distance keeps its number and unit on one line: a no-break space between them, never an ordinary one (release check of 0.7.2: "10 / yd away") [REQ-06]', () => {
    const shown: string[] = []
    for (const m of [0, 9, 120, 402, 403, 999, 1000, 9999, 16100, 1_700_000]) {
      for (const u of ['mi', 'km'] as const) shown.push(fmtDistance(m, u), fmtAbout(m, u))
    }
    for (let i = 0; i < NEAR_STEPS.length; i++) shown.push(fmtNearStep(i, 'mi'), fmtNearStep(i, 'km'))
    for (const s of shown) expect([s, /\d [^\d\s]/.test(s)]).toEqual([s, false])
    expect(fmtDistance(9, 'mi')).toBe('10 yd')
    expect(fmtAbout(80, 'mi')).toBe('about 90 yards')
    expect(fmtNearStep(0, 'km')).toBe('1 kilometre')
  })
})
