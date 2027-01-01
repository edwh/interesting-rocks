<script setup lang="ts">
// The map in the lower half of Which way? (ux.md S-10). The place's pin in the middle and the person's own dot, at the
// closest whole zoom that shows both (lib/place/wayMap.ts), until the person drags or zooms it themselves. The main
// map's base layers, pin drawing, position dot and credit; no position watch of its own (WhichWay.vue has the one).
// Anything that goes wrong here is reported with `failed` and the rest of the screen carries on without the map.
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import '../map/map.css'
import type { Fix } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { pinVariant } from '@rocks/core/icons'
import { useServices } from '~/composables/useServices'
import { useConnectivityStore } from '~/stores/connectivity'
import { useSettingsStore } from '~/stores/settings'
import { BaseLayerManager, osmWanted } from '~/lib/map/baseLayers/manager'
import type { AttributionItem } from '~/lib/map/baseLayers/BaseLayer'
import { OverviewLayer } from '~/lib/map/baseLayers/OverviewLayer'
import { OfflineLayer, openOfflineMap } from '~/lib/map/offline/OfflineLayer'
import { markWords } from '~/lib/map/offline/style'
import { OsmLayer } from '~/lib/map/baseLayers/OsmLayer'
import { PlainBackground } from '~/lib/map/baseLayers/PlainBackground'
import { loadOverview } from '~/lib/map/baseLayers/overviewFile'
import { PositionLayer } from '~/lib/map/PositionLayer'
import { pinHtml } from '~/lib/map/pinLook'
import type { LayerLook } from '~/lib/map/pinLook'
import { MAX_PAN_BOUNDS } from '~/lib/map/rules'
import { nextWayZoom } from '~/lib/place/wayMap'

const props = defineProps<{
  /** The place, in degrees. */
  place: { lat: number; lon: number }
  /** How its pin looks: the layer's colour and glyph. */
  look: LayerLook
  /** The place's name, for the pin's label. */
  name: string
  fix: Fix | null
  heading: number | null
}>()
const emit = defineEmits<{ failed: [] }>()

const { config, log } = useServices()
const connectivity = useConnectivityStore()
const settings = useSettingsStore()

const root = ref<HTMLDivElement | null>(null)
const credit = shallowRef<AttributionItem[]>([])
/** The person has dragged or zoomed: the map stays where they put it until the screen is opened again. */
const byHand = ref(false)

let map: L.Map | null = null
let bases: BaseLayerManager | null = null
let position: PositionLayer | null = null
let programmatic = false
let zoom: number | null = null
const stops: Array<() => void> = []

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** The place in the middle, at a new whole zoom only when the person would leave the map or is well inside it. */
function frame(): void {
  if (map === null || byHand.value) return
  const size = map.getSize()
  const me = props.fix === null ? null : { lat: props.fix.lat, lon: props.fix.lon }
  const next = nextWayZoom(zoom, props.place, me, { w: size.x, h: size.y })
  if (next === zoom) return
  zoom = next
  programmatic = true
  map.setView([props.place.lat, props.place.lon], next, { animate: false })
  programmatic = false
}

function fail(e: unknown): void {
  log.warn('way', 'the map of Which way? could not be made', { error: e instanceof Error ? e.message : String(e) })
  emit('failed')
}

onMounted(() => {
  const el = root.value
  if (el === null) return
  try {
    const animate = !reducedMotion()
    const m = L.map(el, { zoomControl: false, attributionControl: false, minZoom: 4, maxZoom: 19, zoomAnimation: animate, fadeAnimation: animate, markerZoomAnimation: animate, maxBounds: MAX_PAN_BOUNDS, maxBoundsViscosity: 0.7 })
    map = m
    const pinPane = m.createPane('ir-way-pin')
    pinPane.style.zIndex = '600'
    const mePane = m.createPane('ir-position')
    mePane.style.zIndex = '650'
    mePane.style.pointerEvents = 'none'
    m.setView([props.place.lat, props.place.lon], 15, { animate: false })
    frame()

    const html = pinHtml(props.look, pinVariant({ access: 0 }), true)
    L.marker([props.place.lat, props.place.lon], {
      icon: L.divIcon({ className: 'ir-marker', html, iconSize: [48, 48], iconAnchor: [24, 24] }),
      pane: 'ir-way-pin',
      keyboard: false,
      interactive: false,
      title: props.name,
    }).addTo(m)
    position = new PositionLayer(m, 'ir-position')

    m.on('dragstart', () => (byHand.value = true))
    m.on('zoomstart', () => {
      if (!programmatic) byHand.value = true
    })
    m.on('zoomend', () => position?.refreshCircle(props.fix))

    const b = new BaseLayerManager({
      overview: new OfflineLayer({ open: openOfflineMap, words: markWords(t), instead: new OverviewLayer({ load: loadOverview }), log: (msg) => log.warn('way', msg) }),
      osm: new OsmLayer({ tileUrl: config.tileUrl }),
      plain: new PlainBackground(),
      log: (msg) => log.warn('way', msg),
      onChange: () => (credit.value = b.attribution()),
    })
    bases = b
    void b.attach(m).catch(() => undefined)
    stops.push(
      watch(
        [() => connectivity.online, () => settings.values.onlineTiles],
        ([online, onlineTiles]) => void b.setOsm(osmWanted({ online, onlineTiles, tileUrl: config.tileUrl })).catch(() => undefined),
        { immediate: true },
      ),
      watch(
        () => props.fix,
        (f) => {
          if (f === null) position?.clear()
          else position?.setFix(f)
          position?.setHeading(f, props.heading)
          frame()
        },
        { immediate: true },
      ),
      watch(() => props.heading, (h) => position?.setHeading(props.fix, h)),
    )
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        m.invalidateSize()
        // A new size can need a new zoom (the large text setting, a phone turned on its side).
        zoom = null
        frame()
      })
      ro.observe(el)
      stops.push(() => ro.disconnect())
    }
  } catch (e) {
    fail(e)
  }
})

onBeforeUnmount(() => {
  for (const s of stops.splice(0)) s()
  try {
    position?.clear()
    bases?.dispose()
    map?.remove()
  } catch {
    // Leaflet throwing on the way out must not stop the screen closing.
  }
  map = null
  bases = null
  position = null
})
</script>

<template>
  <div class="way-map" data-testid="way-mapview" :data-by-hand="byHand ? 'true' : 'false'">
    <div ref="root" class="way-map-view" role="img" :aria-label="t('way.map_label', { name })" />
    <!-- The credit for the map pictures, readable on any tile; plain words, since tapping it does nothing here. -->
    <p v-if="credit.length > 0" class="way-map-credit" data-testid="way-map-credit">
      <span v-for="a in credit" :key="a.href">{{ a.text }}</span>
    </p>
  </div>
</template>

<style scoped>
.way-map { position: relative; overflow: hidden; isolation: isolate; z-index: 0; background: var(--map-bg); }
.way-map-view { position: absolute; inset: 0; background: var(--map-bg); }
.way-map-credit {
  position: absolute; left: var(--s-2); bottom: var(--s-2); margin: 0; padding: var(--s-1) var(--s-3);
  border-radius: var(--r-ctl); background: color-mix(in srgb, var(--panel) 90%, transparent); color: var(--ink);
  font: 400 12px / 1.4 var(--sans); z-index: 900; pointer-events: none; display: flex; gap: var(--s-3);
}
</style>
