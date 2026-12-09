import { describe, expect, it } from 'vitest'
import { boundsOfPlaces, moveForNear, moveForRow, moveForSearch, moveForWishlist } from './view'

const a = { lat5: 5400000, lon5: -250000 }
const b = { lat5: 5500000, lon5: -150000 }

describe('map moves', () => {
  it('AU-VIEW-01 one search hit flies to it at zoom 14 or closer, several fit with 40 px up to zoom 14, none stays put [REQ-04]', () => {
    expect(moveForSearch('angel', [a])).toEqual({ kind: 'fly', point: [54, -2.5], minZoom: 14 })
    expect(moveForSearch('angel', [a, b])).toEqual({
      kind: 'fit', bounds: { minLat: 54, maxLat: 55, minLon: -2.5, maxLon: -1.5 }, padding: 40, maxZoom: 14,
    })
    expect(moveForSearch('angel', [])).toBeNull()
    expect(moveForSearch('a', [a, b])).toBeNull()
  })

  it('AU-VIEW-02 a start point fits its circle with 24 px of room [REQ-04][REQ-06]', () => {
    const m = moveForNear([54, -2.5], 16093.44)
    expect(m.kind).toBe('fit')
    if (m.kind !== 'fit') return
    expect(m.padding).toBe(24)
    expect(m.bounds.maxLat - m.bounds.minLat).toBeGreaterThan(0.28)
    expect(m.bounds.maxLat - m.bounds.minLat).toBeLessThan(0.30)
  })

  it('AU-VIEW-03 want to visit only fits the list with 40 px no closer than zoom 12, and an empty list does not move the map [REQ-09]', () => {
    expect(moveForWishlist([a, b])).toMatchObject({ kind: 'fit', padding: 40, maxZoom: 12 })
    expect(moveForWishlist([])).toBeNull()
    expect(boundsOfPlaces([])).toBeNull()
  })

  it('AU-VIEW-04 a row tapped centres the map on it at zoom 14 or closer [REQ-03]', () => {
    expect(moveForRow(b)).toEqual({ kind: 'fly', point: [55, -1.5], minZoom: 14 })
  })
})
