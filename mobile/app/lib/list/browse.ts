// What the browse screens (Layers and filters, the list, Places near) need from the rest of the app, gathered in one
// small interface. The page builds one from the stores that own these things and attaches it here; the sheets, which
// the layer host draws outside the page, read it from this store. Tests attach a fake. Nothing here has rules: it
// is a seam, so that these screens do not each reach into four other owners' stores.
import { shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { LatLonBounds, LatLon } from '@rocks/core/geo'
import type { Units } from '@rocks/core/format'
import type { Box, LayerRow, PlacesStore } from '@rocks/core/ports'

/** What the screens ask of the map. Each is a request: the map decides how to move. */
export interface MapCommands {
  /** Centre on a point at this zoom or closer, keeping the zoom if it is already closer; or at just this zoom (`exact`). */
  flyTo(point: LatLon, minZoom: number, exact?: boolean): void
  /** Fit the view to a box. */
  fit(bounds: LatLonBounds, o: { padding: number; maxZoom?: number }): void
  /** One step in or out (+ and -). Left out where the map has no such method yet. */
  zoomBy?(delta: 1 | -1): void
}

export interface BrowseSource {
  /** The opened places store, or null until the database is open. */
  places(): PlacesStore | null
  layers(): readonly LayerRow[]
  units(): Units
  /** My latest position, or null with no fix. */
  position(): LatLon | null
  /** What the map shows now: the box in integers of 1e-5 degree and its centre, null before the map has a view. */
  view(): { box: Box | null; centre: LatLon | null }
  /** Place id to the day it was visited. */
  visited(): ReadonlyMap<string, string>
  /** How many visited places each layer has, by the layer's key (from the saved copy of each place). */
  visitedByLayer(): ReadonlyMap<string, number>
  wanted(): ReadonlySet<string>
  online(): boolean
  /** Changes when the places database is replaced, so lists and counts are asked again. */
  dataVersion(): string
  map: MapCommands
  /** The public site's map page (`siteMapUrl`), for the links in a GPX file and the share link: `<it>#<place id>`. */
  siteUrl(): string
}

export const useBrowseStore = defineStore('browse', () => {
  const source = shallowRef<BrowseSource | null>(null)
  function attach(s: BrowseSource | null): void {
    source.value = s
  }
  return { source, attach }
})
