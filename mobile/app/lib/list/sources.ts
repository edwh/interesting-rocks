// The BrowseSource the page attaches: the browse seam made from what the stores hold. Plain functions over the
// stores, so every read is tracked by Vue and a change in a store reaches the sheets that read it.
import type { LatLon } from '@rocks/core/geo'
import type { Units } from '@rocks/core/format'
import type { Box, LayerRow } from '@rocks/core/ports'
import type { PlaceSnap } from '@rocks/core/ports'
import type { BrowseSource, MapCommands } from './browse'
import type { DataAccess } from './dataAccess'

export interface SourceDeps {
  data: DataAccess
  layers: () => readonly LayerRow[]
  units: () => Units
  position: () => LatLon | null
  view: () => { box: Box | null; centre: LatLon | null }
  visited: () => ReadonlyMap<string, { on: string; snap: PlaceSnap }>
  wanted: () => ReadonlyMap<string, unknown>
  online: () => boolean
  map: MapCommands
  siteUrl: () => string
}

/** Visited ids with their day, and how many each layer has by the layer key saved with each visit. */
export function visitedViews(entries: ReadonlyMap<string, { on: string; snap: PlaceSnap }>): {
  days: Map<string, string>
  byLayer: Map<string, number>
} {
  const days = new Map<string, string>()
  const byLayer = new Map<string, number>()
  for (const [id, e] of entries) {
    days.set(id, e.on)
    byLayer.set(e.snap.layer, (byLayer.get(e.snap.layer) ?? 0) + 1)
  }
  return { days, byLayer }
}

export function createBrowseSource(d: SourceDeps): BrowseSource {
  return {
    places: () => d.data.places(),
    layers: d.layers,
    units: d.units,
    position: d.position,
    view: d.view,
    visited: () => visitedViews(d.visited()).days,
    visitedByLayer: () => visitedViews(d.visited()).byLayer,
    wanted: () => new Set(d.wanted().keys()),
    online: d.online,
    dataVersion: () => d.data.dataVersion(),
    map: d.map,
    siteUrl: d.siteUrl,
  }
}
