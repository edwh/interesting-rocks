<script setup lang="ts">
// Add a place, the form as a full layer (LAYER.PROPOSE, ux.md S-26, new-places.md section 2 step 5): the container around
// AddPlaceForm. It reads the places already within 150 m (public and the person's own) through the place outbox, the open
// layers from the data, the phone's fix for a place put by hand, and the shared tick for sending it; Change goes back into pick
// mode with the form kept; "This is the one" throws the form away (asking first when something is typed) and opens that place's
// card; Send builds the proposal with a new id, saves it through the outbox (which sends it in the background) and closes onto
// the map, centred on the new square pin. Nothing is kept of a form not sent: there are no drafts.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { todayLocal } from '@rocks/core/places'
import {
  nearbyToSend,
  proposalFix,
  proposalFixLine,
  proposalPlaceId,
  type NearbyPlace,
  type PlaceAgreement,
  type ProposalPos,
} from '@rocks/core/proposals'
import { newReportId, reasonWords, type PresenceFix } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { nativePlatform } from '~/lib/adapters/env'
import { useBrowseStore } from '~/lib/list/browse'
import { askPlaceAgreement, discardPlaceSpec, ensurePlaceAgreement, pickNewPlace, registerProposeGuard } from '~/lib/places/addPlace'
import { layerChoices, nearbyNone, nearbyRows, newProposeState, proposeEntered, type ProposeState } from '~/lib/places/form'
import { useConnectivityStore } from '~/stores/connectivity'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import { useMyPlacesStore } from '~/stores/myPlaces'
import { useReportsStore } from '~/stores/reports'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import AddPlaceForm from './AddPlaceForm.vue'

const props = defineProps<{ pos: ProposalPos; layerKey?: string }>()
const emit = defineEmits<{ close: [] }>()

const { clock, log, prefs, alerts, config } = useServices()
const access = useAccountAccess()
const ui = useUiStore()
const browse = useBrowseStore()
const map = useMapStore()
const location = useLocationStore()
const settings = useSettingsStore()
const connectivity = useConnectivityStore()
const reports = useReportsStore()
const myPlaces = useMyPlacesStore()

const today = ref(todayLocal(clock))
const pos = shallowRef<ProposalPos>(props.pos)
const state = ref<ProposeState>(newProposeState(today.value))
const busy = ref(false)
const error = ref<string | null>(null)
/** Sent or thrown away: closing no longer asks. */
let finished = false

const layers = computed(() => browse.source?.layers() ?? [])
const choices = computed(() => layerChoices(layers.value))

// ---- already on the map nearby (CU-PLACE-03), read again whenever the position changes ----
const nearbyRaw = shallowRef<NearbyPlace[] | null>(null)
let nearSeq = 0
async function readNearby(p: ProposalPos): Promise<void> {
  const mine = ++nearSeq
  nearbyRaw.value = null
  const store = browse.source?.places() ?? null
  const outbox = access.places
  try {
    const list = store === null || outbox === null ? [] : await outbox.nearby(store, { lat5: Math.round(p.lat * 1e5), lon5: Math.round(p.lon * 1e5) })
    if (mine === nearSeq) nearbyRaw.value = list
  } catch (e) {
    log.warn('places', 'the places nearby could not be read', { error: e instanceof Error ? e.name : 'error' })
    if (mine === nearSeq) nearbyRaw.value = []
  }
}
watch(pos, (p) => void readNearby(p), { immediate: true })
const nearby = computed(() => (nearbyRaw.value === null ? null : nearbyRows(nearbyRaw.value, layers.value, settings.units)))

// ---- the phone's position, sent only with a place put by hand (CU-PLACE-02, api.md 8.0.4) ----
const mockFix = ref(false)
async function readMock(): Promise<boolean> {
  try {
    return (await alerts.lastFixMock()).mock === true
  } catch {
    return false
  }
}
watch(
  () => location.fix,
  () => void readMock().then((m) => (mockFix.value = m)),
  { immediate: true },
)
function latestFix(): PresenceFix | null {
  const f = location.fix
  return f === null ? null : { lat: f.lat, lon: f.lon, accuracyM: f.accuracyM, atMs: f.atMs, mock: mockFix.value }
}
const fixFor = (send: boolean, nowMs: number) =>
  proposalFix({ method: pos.value.method, send, fix: latestFix(), permission: location.permission, nowMs, dayIsToday: state.value.day === today.value })
const fixLine = computed(() => {
  const l = proposalFixLine(pos.value.method, fixFor(true, clock.now()))
  return l === null ? null : t(l.key, l.params)
})
const sendFix = ref(true)
onMounted(async () => {
  try {
    sendFix.value = await reports.sendFix()
  } catch (e) {
    log.warn('places', 'the position switch could not be read', { error: String(e) })
  }
})
function onSendFix(on: boolean): void {
  sendFix.value = on
  void reports.setSendFix(on).catch((e: unknown) => log.warn('places', 'the position switch could not be kept', { error: String(e) }))
}
let startedHere = false
onMounted(async () => {
  await location.refreshPermission()
  if (location.permission === 'granted' && !location.watching) {
    location.start()
    startedHere = true
  }
})

// ---- Change: back into pick mode, the form kept (stepped aside meanwhile by the layer host and useModalFocus, review 7) ----
function changeWhere(): void {
  pickNewPlace(ui, (p) => (pos.value = p), [pos.value.lat, pos.value.lon])
}

// ---- closing, and "This is the one" ----
const entered = (): boolean => !finished && proposeEntered(state.value)
async function mayLeave(): Promise<boolean> {
  if (!entered()) return true
  return (await ui.confirm(discardPlaceSpec())) === 'confirm'
}
async function onClose(): Promise<void> {
  if (!(await mayLeave())) return
  finished = true
  emit('close')
}
async function same(id: string): Promise<void> {
  const row = nearbyRaw.value?.find((p) => p.id === id)
  if (!row || !(await mayLeave())) return
  finished = true
  emit('close')
  const placeId = row.clientId !== undefined ? proposalPlaceId(row.clientId) : row.id
  ui.openLayer(LAYER.CARD, { key: placeId, props: { placeId } })
  // the person logs a visit there instead, where "the pin is in the wrong place" already exists
  if (row.clientId === undefined) ui.toast(t('propose.same_snack'))
}

// ---- Send ----
async function save(agreement: PlaceAgreement, retried: boolean): Promise<void> {
  const outbox = access.places
  if (outbox === null) {
    error.value = t('error.unknown')
    return
  }
  mockFix.value = await readMock()
  const now = clock.now()
  const p = pos.value
  // the data's own version (the browse seam's dataVersion() carries a change counter after it)
  const dataVersion = browse.source?.places()?.info.dataVersion ?? ''
  const r = await outbox.add({
    id: newReportId(now, Math.random),
    layer: state.value.layer ?? null,
    name: state.value.name,
    note: state.value.note,
    pos: p,
    fix: sendFix.value ? fixFor(true, now) : null,
    day: state.value.day,
    nearby: nearbyToSend(nearbyRaw.value ?? []),
    dataVersion: dataVersion === '' ? null : dataVersion,
    agreement: { version: agreement.version, atMs: agreement.atMs },
    client: { app: config.version, platform: nativePlatform() },
    alsoVisited: state.value.alsoVisited,
  })
  if (!r.ok) {
    // which rule refused it (a field name and a reason code, nothing the person wrote)
    log.info('places', 'the place was refused before saving', { field: r.field, reason: r.reason })
    if (r.reason === 'agreement_outdated' && !retried) {
      const again = await askPlaceAgreement(ui)
      if (again !== null) await save(again, true)
      return
    }
    error.value = t('propose.err.invalid', { reason: reasonWords(r.reason) })
    return
  }
  finished = true
  emit('close')
  map.flyTo([p.lat, p.lon], 17)
  // One sent as "I'm not sure" waits for a layer to be chosen: only the others go on everyone's map with the next update.
  const saved = state.value.layer == null ? t('propose.saved_unsure') : t('propose.saved')
  ui.toast(connectivity.online && access.signedIn.value ? saved : t('propose.saved_offline'))
  void myPlaces.bind(access)
}
async function onSend(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    const agreement = await ensurePlaceAgreement({ ui, access, prefs })
    if (agreement !== null) await save(agreement, false)
  } catch (e) {
    log.warn('places', 'the place could not be saved', { error: e instanceof Error ? e.name : 'error' })
    error.value = t('error.unknown')
  } finally {
    busy.value = false
  }
}

let unguard: (() => void) | null = null
onMounted(() => {
  unguard = registerProposeGuard(entered)
})
onBeforeUnmount(() => {
  unguard?.()
  nearSeq++
  if (startedHere) location.stop()
})
</script>

<template>
  <FullLayer :title="t('propose.title')" testid="propose" @close="onClose">
    <AddPlaceForm
      :pos="pos"
      :state="state"
      :today="today"
      :layers="choices"
      :nearby="nearby"
      :nearby-none="nearbyNone(settings.units)"
      :fix-line="fixLine"
      :send-fix="sendFix"
      :busy="busy"
      :error="error"
      @change="(s) => (state = s)"
      @send="onSend"
      @where="changeWhere"
      @same="same"
      @send-fix="onSendFix"
    />
  </FullLayer>
</template>
