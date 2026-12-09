import { describe, expect, it } from 'vitest'
import { defaultFilters, setLayerOn } from '@rocks/core/filters'
import { LAYERS, layerRow } from './fixtures'
import { layerItems } from './filterview'

describe('layer rows', () => {
  it('AU-FILTERVIEW-01 each layer has its own words, count and whether it is on, with the manifest default where nothing was chosen [REQ-04]', () => {
    const items = layerItems(LAYERS, setLayerOn(defaultFilters(), 'wells', false), new Map([['art', 3]]))
    expect(items.map((i) => [i.key, i.on, i.done])).toEqual([['art', true, 3], ['wells', false, 0], ['rocks', false, 0]])
    expect(items[0]).toMatchObject({ name: 'Andy Goldsworthy', family: 'art', color: '#e34948' })
  })

  it('AU-FILTERVIEW-02 a layer\'s count is its highlights while Highlights only is on, and all its places when it is off (WEB-011) [REQ-04]', () => {
    const layers = [layerRow({ idx: 0, key: 'plaques', name: 'Plaques', placeCount: 21010, tier1Count: 12846 }), layerRow({ idx: 1, key: 'art', name: 'Public art', placeCount: 10652, tier1Count: 2247 })]
    const on = layerItems(layers, { ...defaultFilters(), highlightsOnly: true }, new Map())
    expect(on.map((i) => i.total)).toEqual([12846, 2247])
    const off = layerItems(layers, { ...defaultFilters(), highlightsOnly: false }, new Map())
    expect(off.map((i) => i.total)).toEqual([21010, 10652])
  })
})
