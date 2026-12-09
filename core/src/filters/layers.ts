import { fold } from '../text/fold'
import type { Filters } from './state'

/** The fields of a layer row that the filters need. A `LayerRow` fits. */
export interface FilterLayer {
  idx: number
  key: string
  name: string
  description: string
  family: string
  defaultOn: boolean
}

/** The undo bar after a layer is turned off from the list stays this long (WEB-016). */
export const LAYER_UNDO_MS = 12_000

export type GroupCode = 'art' | 'old' | 'nature' | 'people' | 'museums' | 'more'

/** The group a layer's family belongs to. `old` and `listed` are one group, "Old Britain" (WEB-010). */
export function groupCode(family: string): GroupCode {
  switch (family) {
    case 'art':
      return 'art'
    case 'old':
    case 'listed':
      return 'old'
    case 'nature':
      return 'nature'
    case 'people':
      return 'people'
    case 'museums':
      return 'museums'
    default:
      return 'more'
  }
}

export interface LayerGroup<L extends FilterLayer = FilterLayer> {
  code: GroupCode
  layers: L[]
}

/** Layers folded into groups: groups in order of first appearance, layers in manifest order (WEB-010). */
export function groupLayers<L extends FilterLayer>(layers: readonly L[]): LayerGroup<L>[] {
  const groups = new Map<GroupCode, LayerGroup<L>>()
  for (const l of layers) {
    const code = groupCode(l.family)
    let g = groups.get(code)
    if (!g) groups.set(code, (g = { code, layers: [] }))
    g.layers.push(l)
  }
  return [...groups.values()]
}

/** On if the person chose so, else the manifest's default: a layer added later never stays off by accident (WEB-015, BUG-011). */
export function isLayerOn(f: Filters, layer: Pick<FilterLayer, 'key' | 'defaultOn'>): boolean {
  const chosen = f.layerOverrides[layer.key]
  return chosen === undefined ? layer.defaultOn : chosen
}

/** The `layers.idx` of every layer that is on, for the store's `PlaceFilter` and for `isShown`. */
export function shownLayerIndexes(f: Filters, layers: readonly FilterLayer[]): Set<number> {
  return new Set(layers.filter((l) => isLayerOn(f, l)).map((l) => l.idx))
}

export function setLayerOn(f: Filters, key: string, on: boolean): Filters {
  return { ...f, layerOverrides: { ...f.layerOverrides, [key]: on } }
}

/** All on or All off. Layers this manifest does not list keep whatever was chosen for them. */
export function setAllLayers(f: Filters, layers: readonly FilterLayer[], on: boolean): Filters {
  const layerOverrides = { ...f.layerOverrides }
  for (const l of layers) layerOverrides[l.key] = on
  return { ...f, layerOverrides }
}

/** "N of M on", with All on and All off disabled when they would change nothing (WEB-013). */
export function layerSummary(f: Filters, layers: readonly FilterLayer[]): { on: number; total: number; allOn: boolean; allOff: boolean } {
  const on = layers.filter((l) => isLayerOn(f, l)).length
  return { on, total: layers.length, allOn: on === layers.length, allOff: on === 0 }
}

export function groupSummary(f: Filters, group: LayerGroup): { on: number; total: number } {
  return { on: group.layers.filter((l) => isLayerOn(f, l)).length, total: group.layers.length }
}

export interface FoundLayers<L extends FilterLayer = FilterLayer> {
  /** True while there is text: matching groups are shown open, whatever the remembered open state (WEB-014). */
  active: boolean
  groups: LayerGroup<L>[]
}

/**
 * "Find a layer": a substring of the layer's name, description or group label, ignoring case and accents.
 * `groupLabel` gives the words for a group code, from the text catalogue.
 */
export function findLayers<L extends FilterLayer>(layers: readonly L[], query: string, groupLabel: (code: GroupCode) => string): FoundLayers<L> {
  const q = fold(query)
  const all = groupLayers(layers)
  if (q === '') return { active: false, groups: all }
  const groups: LayerGroup<L>[] = []
  for (const g of all) {
    const label = fold(groupLabel(g.code))
    const layersHere = g.layers.filter((l) => [fold(l.name), fold(l.description), label].some((v) => v.includes(q)))
    if (layersHere.length) groups.push({ code: g.code, layers: layersHere })
  }
  return { active: true, groups }
}

/** A layer's count on its chip: done over total once some of it is visited, else the total (WEB-011). */
export function layerChipCount(done: number, total: number): { showDone: boolean; done: number; total: number } {
  return { showDone: done > 0, done, total }
}
