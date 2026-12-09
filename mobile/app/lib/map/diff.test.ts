import { describe, expect, it } from 'vitest'
import { diffKeys, markerKey } from './diff'
import type { MapItem } from './protocol'

const place = (row: number, over: Partial<Extract<MapItem, { kind: 'place' }>> = {}): MapItem => ({ kind: 'place', lat: 51, lon: -2, row, layer: 1, access: 0, tier: 1, ...over })
const cluster = (id: number, count: number): MapItem => ({ kind: 'cluster', lat: 51, lon: -2, count, id })

describe('markerKey', () => {
  it('CU-DIFF-01 changes with everything that changes the marker, and with nothing else [REQ-03]', () => {
    const base: { visited: Set<number>; wanted: Set<number>; selectedRow: number | null } = { visited: new Set<number>(), wanted: new Set<number>(), selectedRow: null }
    const k = (i: MapItem, o = base) => markerKey(i, o.visited, o.wanted, o.selectedRow)
    expect(k(place(5))).toBe(k(place(5, { lat: 52 }))) // a place keeps its marker if the position is the same row
    expect(k(place(5))).not.toBe(k(place(6)))
    expect(k(place(5))).not.toBe(k(place(5, { layer: 2 })))
    expect(k(place(5))).not.toBe(k(place(5, { access: 1 })))
    expect(k(place(5))).not.toBe(k(place(5), { ...base, visited: new Set([5]) }))
    expect(k(place(5))).not.toBe(k(place(5), { ...base, wanted: new Set([5]) }))
    expect(k(place(5))).not.toBe(k(place(5), { ...base, selectedRow: 5 }))
    expect(k(place(5))).toBe(k(place(5), { ...base, visited: new Set([9]), selectedRow: 9 }))
    expect(k(cluster(1, 5))).not.toBe(k(cluster(1, 6)))
    expect(k(cluster(1, 5))).not.toBe(k(place(1)))
  })
})

describe('diffKeys', () => {
  it('CU-DIFF-02 keeps markers whose key is still wanted, drops the rest and adds the new ones [REQ-03]', () => {
    const d = diffKeys(['a', 'b', 'c'], ['b', 'c', 'd', 'e'])
    expect(d.keep).toEqual(['b', 'c'])
    expect(d.remove).toEqual(['a'])
    expect(d.add).toEqual(['d', 'e'])
  })

  it('CU-DIFF-03 adds everything from nothing and removes everything to nothing [REQ-03]', () => {
    expect(diffKeys([], ['a'])).toEqual({ keep: [], remove: [], add: ['a'] })
    expect(diffKeys(['a'], [])).toEqual({ keep: [], remove: ['a'], add: [] })
  })

  it('CU-DIFF-04 treats a repeated key once [REQ-03]', () => {
    expect(diffKeys(['a'], ['a', 'a', 'b'])).toEqual({ keep: ['a'], remove: [], add: ['b'] })
  })
})
