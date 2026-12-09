<script setup lang="ts">
// The map (architecture.md 9.1). First version: a Leaflet map on the plain background, so the map screen can mount it
// while pins, base layers and position are written. The events and the exposed methods are the contract and stay.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

/** What a move end tells the page: the view in degrees and in integers of 1e-5 degree (the places store's box). */
export interface MapMove {
  centre: [number, number]
  zoom: number
  box: { la0: number; la1: number; lo0: number; lo1: number }
}

const emit = defineEmits<{
  /** The map exists and has a view. */
  ready: []
  /** After every move or zoom has finished. */
  move: [view: MapMove]
  /** A tap on empty map (closes the open card). */
  'empty-tap': []
}>()

const root = ref<HTMLDivElement | null>(null)
let map: L.Map | null = null

function currentMove(m: L.Map): MapMove {
  const b = m.getBounds()
  const c = m.getCenter()
  return {
    centre: [c.lat, c.lng],
    zoom: m.getZoom(),
    box: {
      la0: Math.round(b.getSouth() * 1e5),
      la1: Math.round(b.getNorth() * 1e5),
      lo0: Math.round(b.getWest() * 1e5),
      lo1: Math.round(b.getEast() * 1e5),
    },
  }
}

function flyTo(point: [number, number], minZoom: number): void {
  if (map === null) return
  map.setView(point, Math.max(map.getZoom(), minZoom))
}

function fit(bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number }, o: { padding: number; maxZoom?: number }): void {
  if (map === null) return
  map.fitBounds(
    [[bounds.minLat, bounds.minLon], [bounds.maxLat, bounds.maxLon]],
    { padding: [o.padding, o.padding], maxZoom: o.maxZoom },
  )
}

defineExpose({ flyTo, fit })

onMounted(() => {
  if (root.value === null) return
  map = L.map(root.value, { zoomControl: false, attributionControl: false, minZoom: 4, maxZoom: 19 })
  map.fitBounds([[49.9, -8.2], [60.9, 1.8]], { padding: [16, 16] })
  map.on('moveend', () => map && emit('move', currentMove(map)))
  map.on('click', () => emit('empty-tap'))
  emit('ready')
  emit('move', currentMove(map))
})

onBeforeUnmount(() => {
  map?.remove()
  map = null
})
</script>

<template>
  <div ref="root" class="map-view" data-map-root data-testid="map" />
</template>

<style scoped>
.map-view {
  position: absolute;
  inset: 0;
  background: var(--map-bg);
}
</style>
