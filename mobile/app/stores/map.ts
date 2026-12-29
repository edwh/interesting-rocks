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
  flyTo(point: LatLon, minZoom: number, exact?: boolean): void
  fit(bounds: LatLonBounds, o: { padding: number; maxZoom?: number }): void
  zoomBy(delta: 1 | -1): void
  /** A place card opened over the lower part of the screen: bring the pin into the part that shows (D-UX-27). */
  reveal?(point: LatLon): void
}

/** Reads the points file and starts clustering; what MapView gives the store (the engine lives inside the component). */
export type PinsLoader = () => Promise<{ n: number; ms: number }>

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
  /** The "Overview map unavailable" chip is up (MapView puts it up for six seconds; the pills over the map show it). */
  const overviewNotice = ref(false)
  /** The person has moved the map by hand since the start (decision I-26: the start no longer brings it to them). */
  const movedByHand = ref(false)
  /** A link or a notification tap has brought a place into view since the start (I-26 reads it too). */
  const placeOpened = ref(false)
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
  let pinsLoader: PinsLoader | null = null
  let shellWaiters: Array<() => void> = []

  /** A place brought into view while no map was mounted (a link opened on another screen), flown to once one binds. */
  let pendingFly: { point: LatLon; minZoom: number } | null = null

  function bind(c: MapCommandSet | null): void {
    bound = c
    if (c !== null) {
      if (pendingFly !== null) {
        const { point, minZoom } = pendingFly
        pendingFly = null
        c.flyTo(point, minZoom)
      }
      const waiting = shellWaiters
      shellWaiters = []
      for (const release of waiting) release()
    }
  }
  /** MapView gives the store the way to (re)load the points file into its cluster engine. */
  function bindPins(l: PinsLoader | null): void {
    pinsLoader = l
  }
  const flyTo = (point: LatLon, minZoom: number, exact?: boolean): void => (exact ? bound?.flyTo(point, minZoom, true) : bound?.flyTo(point, minZoom))
  const fit = (b: LatLonBounds, o: { padding: number; maxZoom?: number }): void => bound?.fit(b, o)
  const reveal = (point: LatLon): void => bound?.reveal?.(point)
  const zoomIn = (): void => bound?.zoomBy(1)
  const zoomOut = (): void => bound?.zoomBy(-1)
  /** The shape the browse seam wants (MapCommands): stable, so it can be handed out once. */
  const commands = { flyTo, fit, zoomBy: (delta: 1 | -1): void => bound?.zoomBy(delta) }

  // ---- what the start-up sequence asks (lib/boot/wire.ts) ----
  /** Resolves when a map is mounted (immediately if one is). The caller sets the time limit. */
  const mountShell = (): Promise<void> => (bound !== null ? Promise.resolve() : new Promise<void>((resolve) => void shellWaiters.push(resolve)))
  /** The overview base layer starts by itself when the map mounts (and keeps the plain background if it fails). */
  const startOverview = async (): Promise<void> => undefined
  /** Loads the points file into the cluster engine; null when no map is mounted (another screen is showing). */
  const loadPins = (): Promise<{ n: number; ms: number }> | null => (pinsLoader === null ? null : pinsLoader())
  /** A link opened a place: bring it into view. */
  const flyToPlace = (_id: string, at: { lat: number; lon: number }, minZoom: number, animate: boolean): void => {
    void animate
    placeOpened.value = true
    if (bound === null) pendingFly = { point: [at.lat, at.lon], minZoom }
    else flyTo([at.lat, at.lon], minZoom)
  }

  return {
    view, shown, busy, ready, overviewOff, overviewNotice, movedByHand, placeOpened, attribution, box, centre, zoom,
    layers, pinFilter, visitedRows, wantedRows, selected, near, namesFor,
    commands, bind, bindPins, flyTo, fit, reveal, zoomIn, zoomOut, mountShell, startOverview, loadPins, flyToPlace,
    reportMove: (m: MapMove): void => {
      view.value = m
    },
    reportShown: (s: MapShown): void => {
      shown.value = s
      ready.value = true
    },
    reportHandMove: (): void => {
      movedByHand.value = true
    },
    /** The app came back after a while: what was looked at before no longer keeps the map from the person (I-86). */
    startAfresh: (): void => {
      movedByHand.value = false
      placeOpened.value = false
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
