import { describe, expect, it } from 'vitest'
import { distanceMetres } from '../geo/distance'
import { defaultFilters, type Filters } from './state'
import { createShownContext, isShown, placeFilterFor, progress, type ShownPlace } from './shown'

const LAYERS = [
  { idx: 0, key: 'goldsworthy', name: 'A', description: '', family: 'art', defaultOn: true },
  { idx: 1, key: 'milestones', name: 'B', description: '', family: 'old', defaultOn: false },
  { idx: 2, key: 'listed', name: 'C', description: '', family: 'listed', defaultOn: true },
]
const P = (over: Partial<ShownPlace> = {}): ShownPlace => ({
  id: 'p1', layer: 0, tier: 1, access: 0, lat5: 5400000, lon5: -300000, ...over,
})
const NONE = new Set<string>()
const ctx = (f: Partial<Filters> = {}, visited = NONE, wanted = NONE, near: { centre: readonly [number, number]; radiusM: number } | null = null) =>
  createShownContext({ ...defaultFilters(), ...f }, LAYERS, visited, wanted, near)
const shown = (p: ShownPlace, f: Partial<Filters> = {}, visited = NONE, wanted = NONE, near = null as null | { centre: readonly [number, number]; radiusM: number }) =>
  isShown(p, ctx(f, visited, wanted, near))

describe('isShown (WEB-025)', () => {
  it('CU-FILTER-20 a tier 1 place on a layer that is on, with open access, is shown [REQ-04]', () => {
    expect(shown(P())).toBe(true)
  })
  it('CU-FILTER-21 a place on a layer that is off is hidden, and the layer default counts (WEB-015) [REQ-04]', () => {
    expect(shown(P({ layer: 1 }))).toBe(false)
    expect(shown(P({ layer: 1 }), { layerOverrides: { milestones: true } })).toBe(true)
    expect(shown(P({ layer: 0 }), { layerOverrides: { goldsworthy: false } })).toBe(false)
  })
  it('CU-FILTER-22 highlights only hides tier 2 and turning it off shows them (WEB-021) [REQ-04]', () => {
    expect(shown(P({ tier: 2 }))).toBe(false)
    expect(shown(P({ tier: 2 }), { highlightsOnly: false })).toBe(true)
    expect(shown(P({ tier: 1 }), { highlightsOnly: false })).toBe(true)
  })
  it('CU-FILTER-23 hide visited removes visited places only while it is on (WEB-022) [REQ-04]', () => {
    const visited = new Set(['p1'])
    expect(shown(P(), { hideVisited: true }, visited)).toBe(false)
    expect(shown(P(), { hideVisited: false }, visited)).toBe(true)
    expect(shown(P({ id: 'p2' }), { hideVisited: true }, visited)).toBe(true)
  })
  it('CU-FILTER-24 each of the four access values is hidden by unticking it, unknown included (WEB-024, BUG-001) [REQ-04]', () => {
    const keys = ['open', 'limited', 'unknown', 'gone'] as const
    for (const [code, key] of keys.entries()) {
      const without = keys.filter((k) => k !== key)
      for (const [c2] of keys.entries()) {
        const expected = c2 !== code
        expect(shown(P({ access: c2 as 0 | 1 | 2 | 3 }), { accessShown: [...without] }), `${key} unticked, place access ${c2}`).toBe(expected)
      }
    }
  })
  it('CU-FILTER-25 want to visit only shows the wishlist whatever the layer, tier or access (WEB-023) [REQ-04]', () => {
    const wanted = new Set(['p1'])
    expect(shown(P({ tier: 2, access: 3 }), { visitedOnly: true, hideVisited: true, accessShown: [] }, new Set(['p1']), NONE), 'Visited only asks nothing else').toBe(true)
    expect(shown(P(), { visitedOnly: true }, NONE, new Set(['p1']))).toBe(false)
    const f = { wantedOnly: true }
    expect(shown(P({ layer: 1, tier: 2, access: 3 }), f, NONE, wanted)).toBe(true)
    expect(shown(P({ id: 'other' }), f, NONE, wanted)).toBe(false)
  })
  it('CU-FILTER-26 want to visit only ignores hide visited, as the website does (WEB-025) [REQ-04]', () => {
    const both = new Set(['p1'])
    expect(shown(P(), { wantedOnly: true, hideVisited: true }, both, both)).toBe(true)
  })
  it('CU-FILTER-27 a place outside the near distance is hidden, even a wanted one, and the edge is inside (WEB-023, WEB-025) [REQ-04]', () => {
    const centre = [54, -3] as const
    const there = P({ lat5: 5400000, lon5: -300000 })
    const d = distanceMetres(centre, [54.1, -3])
    const far = P({ lat5: 5410000, lon5: -300000 })
    expect(shown(there, {}, NONE, NONE, { centre, radiusM: 10 })).toBe(true)
    expect(shown(far, {}, NONE, NONE, { centre, radiusM: d - 1 })).toBe(false)
    expect(shown(far, {}, NONE, NONE, { centre, radiusM: d + 1 })).toBe(true)
    expect(shown(far, { wantedOnly: true }, NONE, new Set(['p1']), { centre, radiusM: d - 1 })).toBe(false)
    expect(shown(far, {}, NONE, NONE, { centre, radiusM: d })).toBe(true)
  })
  it('CU-FILTER-28 every combination of layer, tier, access, visited and wished-for agrees with the written rule (WEB-025) [REQ-04]', () => {
    let checked = 0
    for (const layer of [0, 1, 2]) for (const tier of [1, 2] as const) for (const access of [0, 1, 2, 3] as const)
      for (const isVisited of [false, true]) for (const isWanted of [false, true])
        for (const highlightsOnly of [false, true]) for (const hideVisited of [false, true]) for (const wantedOnly of [false, true]) {
          const f = { highlightsOnly, hideVisited, wantedOnly, accessShown: ['open', 'unknown'] as Filters['accessShown'] }
          const got = shown(P({ layer, tier, access }), f, isVisited ? new Set(['p1']) : NONE, isWanted ? new Set(['p1']) : NONE)
          const layerOn = layer !== 1
          const want = wantedOnly ? isWanted : layerOn && (access === 0 || access === 2) && !(hideVisited && isVisited) && (!highlightsOnly || tier === 1)
          expect(got, JSON.stringify({ layer, tier, access, isVisited, isWanted, f })).toBe(want)
          checked++
        }
    expect(checked).toBe(3 * 2 * 4 * 2 * 2 * 2 * 2 * 2)
  })
})

describe('placeFilterFor', () => {
  it('CU-FILTER-29 the store filter leaves out what is not narrowing: all layers, all access, tier [REQ-04]', () => {
    expect(placeFilterFor({ ...defaultFilters(), highlightsOnly: false }, [LAYERS[0]!, LAYERS[2]!])).toEqual({})
    expect(placeFilterFor(defaultFilters(), LAYERS)).toEqual({ layers: [0, 2], tier1Only: true })
    expect(placeFilterFor({ ...defaultFilters(), accessShown: ['open', 'gone'] }, [LAYERS[0]!])).toEqual({ tier1Only: true, access: [0, 3] })
  })
  it('CU-FILTER-30 every layer off gives an empty layer list, which means nothing, not everything [REQ-04]', () => {
    const f = { ...defaultFilters(), layerOverrides: { goldsworthy: false, listed: false } }
    expect(placeFilterFor(f, LAYERS).layers).toEqual([])
  })
})

describe('progress (WEB-056)', () => {
  it('CU-FILTER-31 progress counts shown places that are not gone, and the visited among them [REQ-04]', () => {
    const places = [
      P({ id: 'a' }), P({ id: 'b' }), P({ id: 'c', access: 3 }), P({ id: 'd', layer: 1 }), P({ id: 'e', tier: 2 }), P({ id: 'f', access: 2 }),
    ]
    const visited = new Set(['a', 'c', 'd', 'e'])
    const c = ctx({}, visited)
    const shownPlaces = places.filter((p) => isShown(p, c))
    expect(shownPlaces.map((p) => p.id)).toEqual(['a', 'b', 'c', 'f'])
    expect(progress(shownPlaces, visited)).toEqual({ done: 1, total: 3 })
  })
  it('CU-FILTER-32 nothing shown gives zero of zero [REQ-04]', () => {
    expect(progress([], NONE)).toEqual({ done: 0, total: 0 })
  })
})
