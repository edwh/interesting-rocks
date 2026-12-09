import { describe, expect, it } from 'vitest'
import { defaultFilters } from './state'
import {
  LAYER_UNDO_MS, findLayers, groupCode, groupLayers, groupSummary, isLayerOn, layerChipCount, layerSummary,
  setAllLayers, setLayerOn, shownLayerIndexes,
} from './layers'

const L = (idx: number, key: string, family: string, defaultOn = true, name = key, description = '') => ({
  idx, key, name, description, family, defaultOn,
})
const LAYERS = [
  L(0, 'goldsworthy', 'art', true, 'Andy Goldsworthy', 'Sheepfolds, arches, cones and other permanent works.'),
  L(1, 'gormley', 'art', true, 'Antony Gormley'),
  L(2, 'prehistoric', 'old', true, 'Prehistoric sites'),
  L(3, 'milestones', 'old', false, 'Milestones'),
  L(4, 'listed', 'listed', true, 'Listed buildings'),
  L(5, 'trees', 'nature', true, 'Ancient trees'),
  L(6, 'rocks', 'nature', true, 'Interesting rocks', 'Erratics, tors, logan stones and geological curiosities.'),
  L(7, 'plaques', 'people', true, 'Plaques'),
  L(8, 'museums', 'museums', true, 'Museums'),
  L(9, 'odd', 'strange', true, 'Something else'),
]
const label = (code: string) =>
  ({ art: 'Art in the landscape', old: 'Old Britain', nature: 'Nature and underground', people: 'People and streets', museums: 'Museums and galleries', more: 'More' })[code] ?? code

describe('layer groups', () => {
  it('CU-LAYER-01 old and listed share one group, anything unknown is More (WEB-010) [REQ-04]', () => {
    expect(groupCode('art')).toBe('art')
    expect(groupCode('old')).toBe('old')
    expect(groupCode('listed')).toBe('old')
    expect(groupCode('nature')).toBe('nature')
    expect(groupCode('people')).toBe('people')
    expect(groupCode('museums')).toBe('museums')
    expect(groupCode('whatever')).toBe('more')
  })
  it('CU-LAYER-02 groups come in order of first appearance and layers keep manifest order inside them (WEB-010) [REQ-04]', () => {
    const g = groupLayers(LAYERS)
    expect(g.map((x) => x.code)).toEqual(['art', 'old', 'nature', 'people', 'museums', 'more'])
    expect(g[1]?.layers.map((l) => l.key)).toEqual(['prehistoric', 'milestones', 'listed'])
  })
})

describe('layers on and off', () => {
  it('CU-LAYER-03 a layer nobody has touched takes its manifest default, a changed one keeps the choice (D-UX-22, WEB-015) [REQ-04]', () => {
    const f = { ...defaultFilters(), layerOverrides: { gormley: false, milestones: true } }
    expect(isLayerOn(f, LAYERS[0]!)).toBe(true)
    expect(isLayerOn(f, LAYERS[1]!)).toBe(false)
    expect(isLayerOn(f, LAYERS[3]!)).toBe(true)
    const withNew = [...LAYERS, L(10, 'newbie', 'art', false)]
    expect(isLayerOn(f, withNew[10]!)).toBe(false)
  })
  it('CU-LAYER-04 the first run shows every layer whose default is on, 9 of the 10 (WEB-015) [REQ-04]', () => {
    expect([...shownLayerIndexes(defaultFilters(), LAYERS)].sort()).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9])
  })
  it('CU-LAYER-05 turning a layer on or off records the choice and changes nothing else [REQ-04]', () => {
    const f = defaultFilters()
    const off = setLayerOn(f, 'wells', false)
    expect(off.layerOverrides).toEqual({ wells: false })
    expect(f.layerOverrides).toEqual({})
    expect(setLayerOn(off, 'wells', true).layerOverrides).toEqual({ wells: true })
    expect(off.hideVisited).toBe(f.hideVisited)
  })
  it('CU-LAYER-06 All on and All off set every known layer and leave a layer from the future to its default (WEB-013, BUG-011) [REQ-04]', () => {
    const f = { ...defaultFilters(), layerOverrides: { removed: false } }
    const allOff = setAllLayers(f, LAYERS, false)
    expect(shownLayerIndexes(allOff, LAYERS).size).toBe(0)
    expect(allOff.layerOverrides.removed).toBe(false)
    const allOn = setAllLayers(allOff, LAYERS, true)
    expect(shownLayerIndexes(allOn, LAYERS).size).toBe(10)
  })
  it('CU-LAYER-07 the summary counts layers on and disables All on or All off when they would do nothing (WEB-013) [REQ-04]', () => {
    expect(layerSummary(defaultFilters(), LAYERS)).toEqual({ on: 9, total: 10, allOn: false, allOff: false })
    const all = setAllLayers(defaultFilters(), LAYERS, true)
    expect(layerSummary(all, LAYERS)).toEqual({ on: 10, total: 10, allOn: true, allOff: false })
    expect(layerSummary(setAllLayers(all, LAYERS, false), LAYERS)).toEqual({ on: 0, total: 10, allOn: false, allOff: true })
  })
  it('CU-LAYER-08 a group summary counts its own layers on (WEB-012) [REQ-04]', () => {
    const g = groupLayers(LAYERS)
    expect(groupSummary(defaultFilters(), g[1]!)).toEqual({ on: 2, total: 3 })
  })
  it('CU-LAYER-09 the undo for a layer turned off lasts 12 seconds (WEB-016) [REQ-04]', () => {
    expect(LAYER_UNDO_MS).toBe(12_000)
  })
})

describe('find a layer', () => {
  const find = (q: string) => findLayers(LAYERS, q, label)
  it('CU-LAYER-10 an empty search shows everything and forces nothing open (WEB-014) [REQ-04]', () => {
    const r = find('  ')
    expect(r.active).toBe(false)
    expect(r.groups.flatMap((g) => g.layers)).toHaveLength(10)
  })
  it('CU-LAYER-11 "erratic" finds Interesting rocks through its description (WEB-014) [REQ-04]', () => {
    const r = find('erratic')
    expect(r.active).toBe(true)
    expect(r.groups.map((g) => g.code)).toEqual(['nature'])
    expect(r.groups[0]?.layers.map((l) => l.key)).toEqual(['rocks'])
  })
  it('CU-LAYER-12 the group label matches too, and brings every layer of that group [REQ-04]', () => {
    const r = find('old brit')
    expect(r.groups.map((g) => g.code)).toEqual(['old'])
    expect(r.groups[0]?.layers).toHaveLength(3)
  })
  it('CU-LAYER-13 matching ignores case and accents and finds a name [REQ-04]', () => {
    expect(find('GOLDSWORTHY').groups[0]?.layers[0]?.key).toBe('goldsworthy')
    expect(find('muséums').groups[0]?.layers[0]?.key).toBe('museums')
  })
  it('CU-LAYER-14 no match gives no groups (WEB-014) [REQ-04]', () => {
    const r = find('zzz')
    expect(r.active).toBe(true)
    expect(r.groups).toEqual([])
  })
})

describe('layerChipCount', () => {
  it('CU-LAYER-15 the count reads done over total only once something is visited (WEB-011) [REQ-04]', () => {
    expect(layerChipCount(0, 87)).toEqual({ showDone: false, done: 0, total: 87 })
    expect(layerChipCount(3, 87)).toEqual({ showDone: true, done: 3, total: 87 })
  })
})
