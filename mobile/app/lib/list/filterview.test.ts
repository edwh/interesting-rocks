import { describe, expect, it } from 'vitest'
import { defaultFilters, setLayerOn } from '@rocks/core/filters'
import { LAYERS } from './fixtures'
import { layerItems } from './filterview'

describe('layer rows', () => {
  it('AU-FILTERVIEW-01 each layer has its own words, count and whether it is on, with the manifest default where nothing was chosen [REQ-04]', () => {
    const items = layerItems(LAYERS, setLayerOn(defaultFilters(), 'wells', false), new Map([['art', 3]]))
    expect(items.map((i) => [i.key, i.on, i.done])).toEqual([['art', true, 3], ['wells', false, 0], ['rocks', false, 0]])
    expect(items[0]).toMatchObject({ name: 'Andy Goldsworthy', family: 'art', color: '#e34948' })
  })
})
