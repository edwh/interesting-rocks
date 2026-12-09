// The map's state as the rest of the app sees it (architecture.md 5.2). Thin: the rules are in lib/map. Two directions.
// What the map reports (the view, how many places are shown, busy, the credit) is written by MapView and read by the
// browse screens. What the map is told (the layers, the filter, the marks, the selected place, the start point) is
// written by the page and read by MapView. Commands (fly, fit, zoom) go to whichever map is mounted.
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { NearArea } from '@rocks/core/filters'
import type { LatLon, LatLonBounds } from '@rocks/core/geo'
import type { PlaceRow } from '@rocks/core/ports'
import type { AttributionItem } from '~/lib/map/baseLayers/BaseLayer'
import type { MapMove } from '~/lib/map/MapController'
import type { PinFilter } from '~/lib/map/protocol'
import type { DrawMode, SelectedPin } from '~/lib/map/rules'

/** What a layer row gives the map: the colours and glyph of its pins, and its name for labels. */
export interface MapLayerRow {
  idx: number
  color: string
  ink: string
  icon: string
  name: string
}

export interface MapShown {
  items: number
  places: number
  mode: DrawMode | null
  /** The answer came from an index built for a filter; an empty one then means no place is there. */
  indexed?: boolean
}

/** What MapView binds when it mounts. */
export interface MapCommandSet {
  flyTo(point: LatLon, minZoom: number): void
  fit(bounds: LatLonBounds, o: { padding: number; maxZoom?: number }): void
  zoomBy(delta: 1 | -1): void
}

/** The selected pin for a place of the database. */
export function selectedPin(p: Pick<PlaceRow, 'n' | 'lat5' | 'lon5' | 'layer' | 'access' | 'tier'>): SelectedPin {
  return { row: p.n, lat: p.lat5 / 1e5, lon: p.lon5 / 1e5, layer: p.layer, access: p.access, tier: p.tier }
}

export const useMapStore = defineStore('map', () => {
  // ---- reported by the map ----
  const view = shallowRef<MapMove | null>(null)
  const shown = shallowRef<MapShown>({ items: 0, places: 0, mode: null })
  const busy = ref(false)
  /** True once the map has drawn its first answer. */
  const ready = ref(false)
  const overviewOff = ref(false)
  const attribution = shallowRef<AttributionItem[]>([])
  const box = computed(() => view.value?.box ?? null)
  const centre = computed<LatLon | null>(() => view.value?.centre ?? null)
  const zoom = computed(() => view.value?.zoom ?? null)

  // ---- told to the map ----
  const layers = shallowRef<readonly MapLayerRow[]>([])
  const pinFilter = shallowRef<PinFilter | null>(null)
  const visitedRows = shallowRef<ReadonlySet<number>>(new Set())
  const wantedRows = shallowRef<ReadonlySet<number>>(new Set())
  const selected = shallowRef<SelectedPin | null>(null)
  const near = shallowRef<NearArea | null>(null)
  /** Names for the DOM markers' labels: PlacesStore.namesForNumbers. */
  const namesFor = shallowRef<((rows: number[]) => Promise<Map<number, string>>) | null>(null)

  let bound: MapCommandSet | null = null

  function bind(c: MapCommandSet | null): void {
    bound = c
  }
  const flyTo = (point: LatLon, minZoom: number): void => bound?.flyTo(point, minZoom)
  const fit = (b: LatLonBounds, o: { padding: number; maxZoom?: number }): void => bound?.fit(b, o)
  const zoomIn = (): void => bound?.zoomBy(1)
  const zoomOut = (): void => bound?.zoomBy(-1)
  /** The shape the browse seam wants (MapCommands): stable, so it can be handed out once. */
  const commands = { flyTo, fit }

  return {
    view, shown, busy, ready, overviewOff, attribution, box, centre, zoom,
    layers, pinFilter, visitedRows, wantedRows, selected, near, namesFor,
    commands, bind, flyTo, fit, zoomIn, zoomOut,
    reportMove: (m: MapMove): void => {
      view.value = m
    },
    reportShown: (s: MapShown): void => {
      shown.value = s
      ready.value = true
    },
    reportBusy: (b: boolean): void => {
      busy.value = b
    },
    reportBase: (s: { overviewOff: boolean; attribution: AttributionItem[] }): void => {
      overviewOff.value = s.overviewOff
      attribution.value = s.attribution
    },
    setLayers: (rows: readonly MapLayerRow[]): void => {
      layers.value = rows
    },
    setFilter: (f: PinFilter | null): void => {
      pinFilter.value = f
    },
    setMarks: (visited: ReadonlySet<number>, wanted: ReadonlySet<number>): void => {
      visitedRows.value = visited
      wantedRows.value = wanted
    },
    setSelected: (s: SelectedPin | null): void => {
      selected.value = s
    },
    setNear: (n: NearArea | null): void => {
      near.value = n
    },
    setNamesFor: (fn: ((rows: number[]) => Promise<Map<number, string>>) | null): void => {
      namesFor.value = fn
    },
  }
})
