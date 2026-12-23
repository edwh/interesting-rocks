<script setup lang="ts">
// The map (architecture.md 9.1). The only Vue file that touches lib/map: it owns the element, builds the controller,
// hands what the stores say to it and hands what it reports to the map store. The page mounts <MapView /> once,
// feeds the map store (layers, filter, marks, selected place, start point) and listens for the events below.
// Words from t(); colours from the tokens in map.css.
import { computed, getCurrentInstance, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import 'leaflet/dist/leaflet.css'
import './map.css'
import { t } from '@rocks/core/text'
import { LAYER, ROUTE } from '@rocks/core/nav'
import { proposalIdOfPlace } from '@rocks/core/proposals'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { ownPins } from '~/lib/places/pins'
import { useMyPlacesStore } from '~/stores/myPlaces'
import { useUiStore } from '~/stores/ui'
import { useServices } from '~/composables/useServices'
import { useMapStore } from '~/stores/map'
import { useSettingsStore } from '~/stores/settings'
import { useLocationStore } from '~/stores/location'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useLayoutStore } from '~/stores/layout'
import { delays, hooks } from '~/lib/testhooks'
import { ClusterClient } from '~/lib/map/clusterClient'
import { createInlineTransport, createWorkerTransport } from '~/lib/map/transports'
import { MapController } from '~/lib/map/MapController'
import { LabelCache } from '~/lib/map/LabelCache'
import { BaseLayerManager, osmWanted } from '~/lib/map/baseLayers/manager'
import { OverviewLayer } from '~/lib/map/baseLayers/OverviewLayer'
import { OsmLayer } from '~/lib/map/baseLayers/OsmLayer'
import { PlainBackground } from '~/lib/map/baseLayers/PlainBackground'
import { VIEW_KEY, readView } from '~/lib/map/rules'

const emit = defineEmits<{
  /** The map exists and has a view. */
  ready: []
  /** One place was tapped, or activated from the keyboard: its row number. */
  select: [row: number]
  /** One of the person's own places (a square pin) was tapped: its client id. Open its card. */
  'select-own': [clientId: string]
  /** Several places are under the tap: row numbers, nearest to the touch first. Open the "Which place?" chooser. */
  choose: [rows: number[]]
  /** A tap on empty map: close the open card. */
  'empty-tap': []
  /** The attribution was tapped: open Credits. */
  credits: []
}>()

const { clock, prefs, points, log, config, appLife } = useServices()
const map = useMapStore()
const settings = useSettingsStore()
const location = useLocationStore()
const connectivity = useConnectivityStore()
const data = useDataStore()
const layout = useLayoutStore()
const myPlaces = useMyPlacesStore()
const accountAccess = inject(ACCOUNT_ACCESS_KEY, null)
const ui = useUiStore()
/** The client id of the own place whose card is open, if one is. */
const openOwn = computed(() => {
  const key = ui.layers.find((l) => l.kind === LAYER.CARD)?.key
  return key === undefined ? null : proposalIdOfPlace(key)
})
const { busy, attribution, pinFilter } = storeToRefs(map)
const instance = getCurrentInstance()

const root = ref<HTMLDivElement | null>(null)
/** "Overview map unavailable" has been put up: once per map, however often the base layers report. */
let overviewTold = false
let controller: MapController | null = null
let disposed = false
const cleanups: Array<() => void> = []

const OVERVIEW_URL = `${import.meta.env?.BASE_URL ?? '/'}basemap/overview.pmtiles`

function openCredits(): void {
  emit('credits')
  const router = (instance?.proxy as { $router?: { push(p: string): unknown } } | null)?.$router
  router?.push(ROUTE.SETTINGS_CREDITS)
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

async function loadOverview(): Promise<ArrayBuffer> {
  // An ordinary fetch of the whole file with no Range header (data.md 12.3): the app's own server cannot do ranges.
  const res = await fetch(OVERVIEW_URL)
  if (!res.ok) throw new Error(`${OVERVIEW_URL}: ${res.status}`)
  return res.arrayBuffer()
}

onMounted(async () => {
  const el = root.value
  if (el === null) return
  const d = delays()
  const saved = readView(await prefs.get<unknown>(VIEW_KEY, null))
  if (disposed) return

  const client = new ClusterClient({
    clock,
    makeWorker: typeof Worker === 'undefined' ? null : createWorkerTransport,
    makeInline: () => createInlineTransport(() => performance.now()),
    log: (level, msg) => log[level]('map', msg),
    initTimeoutMs: d.workerReadyMs,
  })
  const bases = new BaseLayerManager({
    overview: new OverviewLayer({ load: loadOverview }),
    osm: new OsmLayer({ tileUrl: config.tileUrl }),
    plain: new PlainBackground(),
    log: (msg) => log.warn('map', msg),
    onChange: () => undefined,
  })
  const labels = new LabelCache(
    (rows) => (map.namesFor ? map.namesFor(rows) : Promise.resolve(new Map())),
    undefined,
    (e) => log.warn('map', 'place names for the markers could not be read', { error: String(e) }),
  )
  const c = new MapController({
    clock,
    delays: d,
    client,
    bases,
    labels,
    saveView: (v) => void prefs.set(VIEW_KEY, v),
    log: (level, msg) => log[level]('map', msg),
    reducedMotion,
    // A side panel at the left on a wide window (ux.md 1.5): places are brought into the part of the map beside it.
    coverLeft: () => layout.coverLeft,
    events: {
      move: (v) => map.reportMove(v),
      select: (row) => emit('select', row),
      selectOwn: (clientId) => emit('select-own', clientId),
      choose: (rows) => emit('choose', rows),
      emptyTap: () => emit('empty-tap'),
      shown: (s) => map.reportShown(s),
      busy: (b) => map.reportBusy(b),
      follow: () => location.setFollow(false),
      handMove: () => map.reportHandMove(),
      base: (s) => {
        map.reportBase(s)
        // "Overview map unavailable", for six seconds. The pills above the map show it, in their column, so it never
        // lies over the search chip (it used to be drawn here, centred, on top of it).
        if (s.overviewOff && !overviewTold) {
          overviewTold = true
          map.overviewNotice = true
          cleanups.push(clock.after(6000, () => (map.overviewNotice = false)))
        }
      },
    },
  })
  controller = c
  c.mount(el, saved)
  map.bind({
    flyTo: (p, z) => c.flyTo(p, z),
    fit: (b, o) => c.fit(b, o),
    zoomBy: (delta) => c.zoomBy(delta),
    reveal: (p) => c.reveal(p),
  })
  const api = hooks()?.api
  if (api) api.map = c.testApi()

  // What the stores say, now and when it changes.
  const stop = [
    watch(() => map.layers, (rows) => c.setLayers(rows), { immediate: true }),
    watch(pinFilter, (f) => f !== null && c.setFilter(f), { immediate: true }),
    watch([() => map.visitedRows, () => map.wantedRows], ([v, w]) => c.setMarks(v, w), { immediate: true }),
    watch(() => map.selected, (s) => c.setSelected(s), { immediate: true }),
    watch(() => map.near, (n) => c.setNear(n), { immediate: true }),
    watch([() => location.fix, () => location.headingDeg], ([fix, heading]) => c.setFix(fix, heading), { immediate: true }),
    watch(() => location.follow, (on) => c.setFollow(on ? 'centre' : 'off'), { immediate: true }),
    watch(
      [() => connectivity.online, () => settings.values.onlineTiles],
      ([online, onlineTiles]) => c.setOsm(osmWanted({ online, onlineTiles, tileUrl: config.tileUrl })),
      { immediate: true },
    ),
  ]
  cleanups.push(...stop)

  // The theme changes the colours the canvas pins read from the tokens.
  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(() => c.refreshTheme())
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-contrast', 'class'] })
    cleanups.push(() => mo.disconnect())
  }
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => c.resized())
    ro.observe(el)
    cleanups.push(() => ro.disconnect())
  }
  cleanups.push(appLife.onBackground(() => c.flush()))

  // The points file is read once and given to the engine; the map does not wait for it.
  // The start-up sequence asks for the same load through the map store (boot step 5), so it learns how many places
  // there are and when the pins are in; a retry after a failure reads the file again.
  let loading: Promise<{ n: number; ms: number }> | null = null
  const loadPins = (): Promise<{ n: number; ms: number }> => {
    if (loading !== null) return loading
    const attempt = (async () => {
      const buf = await points.load()
      const r = await client.init(buf, Math.max(1, map.layers.length))
      log.info('map', 'points loaded', { n: r.n, ms: Math.round(r.ms) })
      return r
    })()
    loading = attempt
    attempt.catch((e: unknown) => {
      if (loading === attempt) loading = null
      log.error('map', 'the points file could not be read', { error: e instanceof Error ? e.message : String(e) })
    })
    return attempt
  }
  map.bindPins(loadPins)
  void loadPins().catch(() => undefined)

  // The places were updated (data.md D-DATA-25, `dataChanged`): the points file of the new version goes to the same
  // engine, and the filter is sent again, since the index of the old file is gone. A version first set while the map
  // was mounting is not a change: the first load above read it.
  cleanups.push(
    watch(
      () => data.dataVersion,
      (now, before) => {
        if (before === '' || now === '' || now === before) return
        const attempt = (async () => {
          const buf = await points.load()
          const r = await client.reload(buf, Math.max(1, map.layers.length, data.layers.length))
          log.info('map', 'points reloaded for new places', { n: r.n, ms: Math.round(r.ms), dataVersion: now })
          if (pinFilter.value !== null) c.setFilter(pinFilter.value)
          return r
        })()
        loading = attempt
        attempt.catch((e: unknown) => {
          if (loading === attempt) loading = null
          log.error('map', 'the points file of the new places could not be read', { error: e instanceof Error ? e.message : String(e) })
        })
      },
    ),
  )

  // The person's own places not yet in the public data: square pins on their own pane (new-places.md 2.6), the one whose card
  // is open drawn selected. Read again when the places are replaced (which may put one on the map for everyone).
  cleanups.push(
    watch(
      [() => myPlaces.rows, () => data.layers, openOwn],
      ([rows, layers, sel]) => c.setOwnPins(ownPins(rows, layers, sel)),
      { immediate: true },
    ),
    watch(() => data.dataVersion, () => void myPlaces.refresh()),
  )
  void myPlaces.bind(accountAccess)

  emit('ready')
})

onBeforeUnmount(() => {
  disposed = true
  for (const f of cleanups.splice(0)) f()
  // Its six-second timer has just been cancelled: the chip must not outlive the map that put it up.
  map.overviewNotice = false
  map.bind(null)
  map.bindPins(null)
  const api = hooks()?.api
  if (api && controller !== null) delete api.map
  controller?.dispose()
  controller = null
})

defineExpose({
  flyTo: (p: [number, number], z: number) => controller?.flyTo(p, z),
  testApi: () => controller?.testApi(),
})
</script>

<template>
  <div class="map-wrap">
    <div ref="root" class="map-view" data-map-root data-testid="map" />
    <!-- "No places here" is said once, by the pills above the map (MapPills). It used to be drawn here too, in the
         middle of the map, where it sat over the person's own dot while the map followed them. -->
    <div v-if="busy" class="map-chip map-loading" role="status" data-testid="map-loading">{{ t('map.loading') }}</div>
    <p v-if="attribution.length > 0" class="map-attribution" data-testid="map-attribution">
      <a
        v-for="a in attribution"
        :key="a.href"
        :href="a.href"
        @click.prevent="openCredits"
      >{{ a.text }}</a>
    </p>
  </div>
</template>

<style scoped>
/* Its own stacking context: Leaflet's panes carry z-indexes up to 1000 and must not rise over the page's top bar and controls. */
.map-wrap { position: absolute; inset: 0; overflow: hidden; z-index: 0; isolation: isolate; }
.map-view { position: absolute; inset: 0; background: var(--map-bg); }

/* Chips: text on a 90 percent panel plate, 12.4:1 or better (ux.md section A). */
.map-chip {
  position: absolute;
  /* In the middle of the part of the map an open side panel leaves (--cover-left, ux.md 1.5; 0 on a phone). */
  left: calc(50% + var(--cover-left, 0px) / 2);
  transform: translateX(-50%);
  max-width: calc(100% - var(--cover-left, 0px) - 2 * var(--page-pad));
  padding: var(--s-2) var(--s-5);
  border: 1px solid var(--edge);
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--panel) 90%, transparent);
  color: var(--ink);
  font: 400 var(--fs-small, 13px) / 1.45 var(--sans);
  box-shadow: var(--shadow-float);
  z-index: 800;
  pointer-events: none;
}
.map-loading { bottom: calc(var(--safe-bottom) + var(--target) + var(--s-9) + var(--s-9)); }

/* The credit: bottom left, 12 px on a 90 percent panel, always shown with the map, never behind another control (D-UX-19). */
.map-attribution {
  position: absolute;
  /* Beside an open side panel and inside the left safe area (a phone on its side, ux.md 1.5). */
  left: calc(var(--s-3) + var(--safe-left) + var(--cover-left, 0px));
  /* Just above the page's bottom row (Filters, List, Locate), so no control covers it. */
  bottom: calc(var(--safe-bottom) + var(--s-5) + var(--target) + var(--s-3) + var(--s-3));
  margin: 0;
  padding: var(--s-1) var(--s-3);
  border-radius: var(--r-ctl);
  background: color-mix(in srgb, var(--panel) 90%, transparent);
  font: 400 12px / 1.4 var(--sans);
  z-index: 900;
  display: flex;
  gap: var(--s-3);
}
.map-attribution a { color: var(--ink); text-decoration: underline; display: inline-flex; align-items: center; min-height: 24px; }
</style>
