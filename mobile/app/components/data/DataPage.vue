<script setup lang="ts">
// S-19 Places on this phone, the container (ux.md S-19, data.md 7.3 and D-DATA-25): the data store's places, the update
// machine in words (updateWords.ts), Check for updates, Update now / Not now, Try again, the update choice kept in the
// settings, and the saved places that left the map with Keep, Find it, Relink and the question for an uncertain guess.
// The drawing is DataView.vue.
//
// "Not now" puts the offer away on this page until the machine's state next changes (the next check); the offer itself
// stays with the machine, so the Settings row and a later visit still show it (ux.md S-19: "the Settings row and the data
// page keep the offer with its size").
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { fmtDistance } from '@rocks/core/format'
import type { GonePlace } from '~/lib/data/dataService'
import { ROUTE } from '~/lib/routes'
import { useDataStore } from '~/stores/data'
import { useMapStore } from '~/stores/map'
import { useSettingsStore } from '~/stores/settings'
import DataView from './DataView.vue'
import type { PickerRow } from './DataView.vue'
import { dataLine } from './updateWords'
import type { DataLine } from './updateWords'

const data = useDataStore()
const settings = useSettingsStore()
const router = useRouter()

/** The zoom "Find it" opens the map at: close enough to see the spot among its neighbours. */
const FIND_ZOOM = 15

const hidden = ref(false)
watch(
  () => data.update,
  () => {
    hidden.value = false
  },
)

const line = computed<DataLine>(() => {
  const l = dataLine(data.update, data.lastResult, { count: data.count, dataDate: data.dataDate })
  return hidden.value && l.kind === 'offer' ? { kind: 'none' } : l
})

const layerName = (key: string): string => data.layers.find((l) => l.key === key)?.name ?? ''

// ---- places that left the map ----
onMounted(() => void data.refreshGone())
watch(
  () => data.changes,
  () => void data.refreshGone(),
)

/** The open Relink choice: the place whose lists move, and the guess it replaces for "No, choose another". */
const picking = shallowRef<{ place: GonePlace; rows: readonly PickerRow[] } | null>(null)
const picker = computed(() => (picking.value === null ? null : { forId: picking.value.place.id, rows: picking.value.rows }))

async function openPicker(place: GonePlace): Promise<void> {
  const near = await data.nearby({ lat5: place.lat5, lon5: place.lon5 })
  const units = settings.values.units
  const rows = near
    .filter((r) => place.kind !== 'unsure' || r.id !== place.newId)
    .map((r) => ({ id: r.id, name: r.name, layerName: data.layers.find((l) => l.idx === r.layer)?.name ?? '', distance: fmtDistance(r.distM, units) }))
  picking.value = { place, rows }
}

async function pick(id: string): Promise<void> {
  const p = picking.value
  if (p === null) return
  picking.value = null
  await data.relinkGone(p.place.id, id, p.place.kind === 'unsure' ? p.place.newId : undefined)
}

async function find(place: GonePlace): Promise<void> {
  await router.push(ROUTE.MAP)
  useMapStore().flyToPlace(place.id, { lat: place.lat5 / 1e5, lon: place.lon5 / 1e5 }, FIND_ZOOM, false)
}

const run = (p: Promise<unknown>): void => void p.catch(() => undefined)
</script>

<template>
  <DataView
    :count="data.open ? data.count : null"
    :data-date="data.dataDate || null"
    :size-bytes="data.sizeBytes"
    :line="line"
    :busy="data.busy"
    :mode="settings.values.dataMode"
    :gone="data.gone"
    :layer-name="layerName"
    :picker="picker"
    @check="run(data.check({ manual: true }))"
    @update="run(data.download())"
    @later="hidden = true"
    @retry="run(data.retry())"
    @mode="(value) => settings.change({ key: 'dataMode', value })"
    @keep="(g) => run(data.keepGone(g.id))"
    @find="(g) => run(find(g))"
    @relink="(g) => run(openPicker(g))"
    @confirm="(g) => run(data.confirmLink(g.id))"
    @reject="(g) => run(openPicker(g))"
    @pick="(id) => run(pick(id))"
    @cancel-pick="picking = null"
  />
</template>
