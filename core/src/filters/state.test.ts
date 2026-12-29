import { describe, expect, it } from 'vitest'
import { FILTERS_VERSION, defaultFilters, filterBadge, forStorage, readFilters, resetFilters } from './state'

describe('the stored filter shape', () => {
  it('CU-FILTER-01 the defaults: highlights on, everything else off, all four access values shown (WEB-021) [REQ-04]', () => {
    expect(defaultFilters()).toEqual({
      v: 1,
      layerOverrides: {},
      highlightsOnly: true,
      hideVisited: false,
      wantedOnly: false,
      visitedOnly: false,
      accessShown: ['open', 'limited', 'unknown', 'gone'],
      near: { mode: 'off', stepIndex: 5 },
    })
    expect(FILTERS_VERSION).toBe(1)
  })
  it('CU-FILTER-02 nothing stored, or junk stored, reads as the defaults [REQ-04]', () => {
    for (const raw of [undefined, null, 5, 'x', [], true]) expect(readFilters(raw)).toEqual(defaultFilters())
  })
  it('CU-FILTER-03 missing fields take their defaults at read time and a stored value is kept (D-ARCH-16) [REQ-04]', () => {
    const f = readFilters({ v: 1, hideVisited: true })
    expect(f.hideVisited).toBe(true)
    expect(f.highlightsOnly).toBe(true)
    expect(f.accessShown).toEqual(['open', 'limited', 'unknown', 'gone'])
  })
  it('CU-FILTER-04 only an explicit false turns highlights off (WEB-021) [REQ-04]', () => {
    expect(readFilters({ highlightsOnly: false }).highlightsOnly).toBe(false)
    expect(readFilters({ highlightsOnly: 0 }).highlightsOnly).toBe(true)
    expect(readFilters({ highlightsOnly: 'no' }).highlightsOnly).toBe(true)
  })
  it('CU-FILTER-05 want to visit only is never remembered, even if a file says so (WEB-023) [REQ-04]', () => {
    expect(readFilters({ wantedOnly: true }).wantedOnly).toBe(false)
    expect(readFilters({ visitedOnly: true }).visitedOnly).toBe(false)
    expect(forStorage({ ...defaultFilters(), visitedOnly: true }).visitedOnly).toBe(false)
    expect(filterBadge({ ...defaultFilters(), visitedOnly: true })).toBe(2)
    expect(forStorage({ ...defaultFilters(), wantedOnly: true }).wantedOnly).toBe(false)
  })
  it('CU-FILTER-06 layer choices keep booleans only, and keep layers this manifest does not know (D-ARCH-16) [REQ-04]', () => {
    const f = readFilters({ layerOverrides: { wells: false, rocks: true, later: false, bad: 'yes', worse: 1 } })
    expect(f.layerOverrides).toEqual({ wells: false, rocks: true, later: false })
    expect(readFilters({ layerOverrides: [true] }).layerOverrides).toEqual({})
  })
  it('CU-FILTER-07 access is stored as the shown set: known values only, in the usual order [REQ-04]', () => {
    expect(readFilters({ accessShown: ['gone', 'open', 'open', 'wild'] }).accessShown).toEqual(['open', 'gone'])
    expect(readFilters({ accessShown: [] }).accessShown).toEqual([])
    expect(readFilters({ accessShown: ['wild'] }).accessShown).toEqual(['open', 'limited', 'unknown', 'gone'])
    expect(readFilters({ accessShown: 'open' }).accessShown).toEqual(['open', 'limited', 'unknown', 'gone'])
  })
  it('CU-FILTER-08 unknown keys are dropped (BUG-015) [REQ-04]', () => {
    const f = readFilters({ hiddenLayers: ['x'], hiddenAccess: ['open'], openFams: ['a'], hideVisited: true }) as unknown as Record<string, unknown>
    expect(Object.keys(f).sort()).toEqual(['accessShown', 'hideVisited', 'highlightsOnly', 'layerOverrides', 'near', 'v', 'visitedOnly', 'wantedOnly'])
  })
  it('CU-FILTER-09 a searched starting point and its step are kept (WEB-046) [REQ-04]', () => {
    const f = readFilters({ near: { mode: 'place', placeLabel: 'PR3 2NX', ll: [53.8, -2.7], stepIndex: 7 } })
    expect(f.near).toEqual({ mode: 'place', placeLabel: 'PR3 2NX', ll: [53.8, -2.7], stepIndex: 7 })
    const byId = readFilters({ near: { mode: 'place', placeId: 'wd-q1', placeLabel: 'Angel', stepIndex: 2 } })
    expect(byId.near).toEqual({ mode: 'place', placeId: 'wd-q1', placeLabel: 'Angel', stepIndex: 2 })
  })
  it('CU-FILTER-10 my location is never remembered but its step is (WEB-046) [REQ-04][REQ-06]', () => {
    expect(readFilters({ near: { mode: 'me', stepIndex: 3 } }).near).toEqual({ mode: 'off', stepIndex: 3 })
    expect(forStorage({ ...defaultFilters(), near: { mode: 'me', stepIndex: 9 } }).near).toEqual({ mode: 'off', stepIndex: 9 })
  })
  it('CU-FILTER-11 a starting point with no id and no usable position falls back to off; the step survives (BUG-014) [REQ-04]', () => {
    expect(readFilters({ near: { mode: 'place', placeLabel: 'x', stepIndex: 4 } }).near).toEqual({ mode: 'off', stepIndex: 4 })
    expect(readFilters({ near: { mode: 'place', ll: [200, 0], stepIndex: 4 } }).near).toEqual({ mode: 'off', stepIndex: 4 })
    expect(readFilters({ near: { mode: 'place', ll: ['a', 0], stepIndex: 4 } }).near).toEqual({ mode: 'off', stepIndex: 4 })
    expect(readFilters({ near: { mode: 'sideways', stepIndex: 4 } }).near).toEqual({ mode: 'off', stepIndex: 4 })
  })
  it('CU-FILTER-12 an out-of-range step is clamped to 10 miles on load (BUG-014) [REQ-04]', () => {
    expect(readFilters({ near: { mode: 'off', stepIndex: 40 } }).near.stepIndex).toBe(5)
    expect(readFilters({ near: { stepIndex: -2 } }).near.stepIndex).toBe(5)
  })
  it('CU-FILTER-13 reading what was stored gives the same filters back [REQ-04]', () => {
    const f = { ...defaultFilters(), hideVisited: true, highlightsOnly: false, accessShown: ['open', 'gone'] as const }
    const stored = JSON.parse(JSON.stringify(forStorage({ ...f, accessShown: [...f.accessShown] })))
    expect(readFilters(stored)).toEqual({ ...f, accessShown: ['open', 'gone'] })
  })
})

describe('filterBadge', () => {
  it('CU-FILTER-14 a new person sees 1: highlights only (WEB-020) [REQ-04]', () => {
    expect(filterBadge(defaultFilters())).toBe(1)
  })
  it('CU-FILTER-15 the badge counts highlights, hide visited, want to visit only and each unticked access value (WEB-020) [REQ-04]', () => {
    const f = { ...defaultFilters(), highlightsOnly: false }
    expect(filterBadge(f)).toBe(0)
    expect(filterBadge({ ...f, hideVisited: true })).toBe(1)
    expect(filterBadge({ ...f, hideVisited: true, wantedOnly: true })).toBe(2)
    expect(filterBadge({ ...f, accessShown: ['open'] })).toBe(3)
    expect(filterBadge({ ...defaultFilters(), hideVisited: true, wantedOnly: true, accessShown: [] })).toBe(1 + 1 + 1 + 4)
  })
})

describe('resetFilters', () => {
  it('CU-FILTER-16 back to the usual filters leaves the layers and the start point alone (S-05) [REQ-04]', () => {
    const f = {
      ...defaultFilters(), highlightsOnly: false, hideVisited: true, wantedOnly: true, accessShown: ['open' as const],
      layerOverrides: { wells: false }, near: { mode: 'place' as const, placeId: 'a', placeLabel: 'A', stepIndex: 2 },
    }
    expect(resetFilters(f)).toEqual({ ...defaultFilters(), layerOverrides: { wells: false }, near: f.near })
  })
})
