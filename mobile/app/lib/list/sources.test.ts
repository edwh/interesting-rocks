import { describe, expect, it } from 'vitest'
import { LAYERS } from './fixtures'
import { createBrowseSource, visitedViews } from './sources'

const snap = (layer: string) => ({ placeId: 'x', name: 'X', layer, lat5: 0, lon5: 0 })

describe('browse source', () => {
  it('AU-SOURCE-01 visited days and the count for each layer come from the saved copies of the visited places [REQ-09]', () => {
    const v = visitedViews(new Map([
      ['a', { on: '2026-12-05', snap: snap('art') }],
      ['b', { on: '2026-12-06', snap: snap('art') }],
      ['c', { on: '2026-01-01', snap: snap('wells') }],
    ]))
    expect([...v.days]).toEqual([['a', '2026-12-05'], ['b', '2026-12-06'], ['c', '2026-01-01']])
    expect([...v.byLayer]).toEqual([['art', 2], ['wells', 1]])
  })

  it('AU-SOURCE-02 the source reads each store function when asked, so a change in a store is seen at once [REQ-04]', () => {
    let units: 'mi' | 'km' = 'mi'
    const wanted = new Map<string, unknown>([['a', 1]])
    const s = createBrowseSource({
      data: { places: () => null, dataVersion: () => 'v7' },
      layers: () => LAYERS, units: () => units, position: () => null, view: () => ({ box: null, centre: null }),
      visited: () => new Map(), wanted: () => wanted, online: () => true,
      map: { flyTo: () => undefined, fit: () => undefined }, siteUrl: () => 'https://example.test/',
    })
    expect(s.units()).toBe('mi')
    units = 'km'
    expect(s.units()).toBe('km')
    expect([...s.wanted()]).toEqual(['a'])
    wanted.set('b', 2)
    expect([...s.wanted()]).toEqual(['a', 'b'])
    expect(s.dataVersion()).toBe('v7')
    expect(s.places()).toBeNull()
  })
})
