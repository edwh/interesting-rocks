import { describe, expect, it } from 'vitest'
import { defaultFilters, setLayerOn } from '@rocks/core/filters'
import type { FilterLayer } from '@rocks/core/filters'
import { hiddenByFilters } from './hidden'

const layers: FilterLayer[] = [
  { idx: 1, key: 'art', name: 'Art', description: '', family: 'art', defaultOn: true },
  { idx: 2, key: 'old', name: 'Old', description: '', family: 'old', defaultOn: false },
]
const place = (over: Partial<{ id: string; layer: number; tier: 1 | 2; access: 0 | 1 | 2 | 3; lat5: number; lon5: number }> = {}) => ({
  id: 'p', layer: 1, tier: 1 as const, access: 0 as const, lat5: 5400000, lon5: -300000, ...over,
})
const none = { has: () => false }
const base = { filters: defaultFilters(), layers, visited: none, wanted: none, near: null }

describe('hiddenByFilters', () => {
  it('AU-HIDDEN-01 a place on a layer that is on is not hidden; one on a layer that is off is [REQ-03][REQ-04]', () => {
    expect(hiddenByFilters(place(), base)).toBe(false)
    expect(hiddenByFilters(place({ layer: 2 }), base)).toBe(true)
    expect(hiddenByFilters(place({ layer: 2 }), { ...base, filters: setLayerOn(base.filters, 'old', true) })).toBe(false)
  })

  it('AU-HIDDEN-02 highlights only hides the ordinary places, and an unticked access value hides its places [REQ-04]', () => {
    expect(hiddenByFilters(place({ tier: 2 }), base)).toBe(true)
    expect(hiddenByFilters(place({ tier: 2 }), { ...base, filters: { ...base.filters, highlightsOnly: false } })).toBe(false)
    expect(hiddenByFilters(place({ access: 3 }), { ...base, filters: { ...base.filters, accessShown: ['open'] } })).toBe(true)
  })

  it('AU-HIDDEN-03 hide visited, want to visit only and the near circle each hide what they should [REQ-04]', () => {
    const seen = { has: (id: string) => id === 'p' }
    expect(hiddenByFilters(place(), { ...base, visited: seen, filters: { ...base.filters, hideVisited: true } })).toBe(true)
    expect(hiddenByFilters(place(), { ...base, filters: { ...base.filters, wantedOnly: true } })).toBe(true)
    expect(hiddenByFilters(place(), { ...base, wanted: seen, filters: { ...base.filters, wantedOnly: true } })).toBe(false)
    const near = { centre: [54.0, -3.0] as const, radiusM: 1000 }
    expect(hiddenByFilters(place(), { ...base, near })).toBe(false)
    expect(hiddenByFilters(place({ lat5: 5500000 }), { ...base, near })).toBe(true)
  })
})
