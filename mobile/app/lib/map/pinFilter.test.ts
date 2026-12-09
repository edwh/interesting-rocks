import { describe, expect, it } from 'vitest'
import { defaultFilters, setLayerOn } from '@rocks/core/filters'
import type { FilterLayer } from '@rocks/core/filters'
import { buildPinFilter, rowsFromIds, sortedRows } from './pinFilter'

const layer = (idx: number, key: string, defaultOn: boolean): FilterLayer => ({ idx, key, name: key, description: '', family: 'art', defaultOn })
const LAYERS = [layer(0, 'a', true), layer(1, 'b', false), layer(2, 'c', true), layer(5, 'f', true)]

describe('buildPinFilter', () => {
  it('CU-PINSPEC-01 lists the layers that are on, taking the manifest default where the person chose nothing [REQ-04]', () => {
    const f = buildPinFilter({ filters: defaultFilters(), layers: LAYERS })
    expect(f.layers).toEqual([0, 2, 5])
    const on = buildPinFilter({ filters: setLayerOn(setLayerOn(defaultFilters(), 'b', true), 'c', false), layers: LAYERS })
    expect(on.layers).toEqual([0, 1, 5])
  })

  it('CU-PINSPEC-02 carries highlights, hide visited and want to visit only as the filters say [REQ-04]', () => {
    const d = buildPinFilter({ filters: defaultFilters(), layers: LAYERS })
    expect([d.highlightsOnly, d.hideVisited, d.wantedOnly]).toEqual([true, false, false])
    const f = buildPinFilter({ filters: { ...defaultFilters(), highlightsOnly: false, hideVisited: true, wantedOnly: true }, layers: LAYERS })
    expect([f.highlightsOnly, f.hideVisited, f.wantedOnly]).toEqual([false, true, true])
  })

  it('CU-PINSPEC-03 turns the access values shown into a mask by their codes: open 0, limited 1, unknown 2, gone 3 [REQ-04]', () => {
    expect(buildPinFilter({ filters: defaultFilters(), layers: LAYERS }).accessMask).toBe(0b1111)
    expect(buildPinFilter({ filters: { ...defaultFilters(), accessShown: ['open', 'gone'] }, layers: LAYERS }).accessMask).toBe(0b1001)
    expect(buildPinFilter({ filters: { ...defaultFilters(), accessShown: [] }, layers: LAYERS }).accessMask).toBe(0)
  })

  it('CU-PINSPEC-04 passes the visited and wanted rows sorted, and a search or a start point only when given [REQ-04]', () => {
    const none = buildPinFilter({ filters: defaultFilters(), layers: LAYERS })
    expect(none.near).toBeUndefined()
    expect(none.rows).toBeUndefined()
    const f = buildPinFilter({
      filters: defaultFilters(),
      layers: LAYERS,
      visitedRows: [9, 3, 5],
      wantedRows: new Set([8, 1]),
      near: { centre: [51.5074, -0.1278], radiusM: 1609.344 },
      searchRows: [30, 20, 10],
    })
    expect(Array.from(f.visited)).toEqual([3, 5, 9])
    expect(Array.from(f.wanted)).toEqual([1, 8])
    expect(f.near).toEqual({ lat5: 5150740, lon5: -12780, radiusM: 1609.344 })
    expect(Array.from(f.rows as Uint32Array)).toEqual([10, 20, 30])
  })
})

describe('sortedRows', () => {
  it('CU-PINSPEC-05 sorts, drops repeats and drops anything that is not a row number [REQ-04]', () => {
    expect(Array.from(sortedRows([5, 3, 5, 0, -2, 1.5, Number.NaN, 7]))).toEqual([3, 5, 7])
    expect(sortedRows([]).length).toBe(0)
  })
})

describe('rowsFromIds', () => {
  it('CU-PINSPEC-06 turns place ids into sorted row numbers through the store and ignores ids it does not know [REQ-04]', async () => {
    const places = { numbersForIds: async (ids: readonly string[]) => new Map(ids.filter((i) => i !== 'gone').map((i, k) => [i, 100 - k])) }
    const rows = await rowsFromIds(places, new Set(['x', 'gone', 'y']))
    expect(Array.from(rows)).toEqual([99, 100])
    expect((await rowsFromIds(places, new Set())).length).toBe(0)
  })

  it('CU-PINSPEC-07 gives no rows, rather than failing, when the store cannot answer [REQ-04]', async () => {
    const places = { numbersForIds: async () => { throw new Error('closed') } }
    expect((await rowsFromIds(places, new Set(['x']))).length).toBe(0)
  })
})
