<script setup lang="ts">
// The Which way? layer (ux.md S-10, container). It watches the position while it is open, turns the latest fix and
// heading into a `WayView`, keeps the shown text and the reader line to their rates, buzzes once on arrival, and keeps
// the screen on where the WebView allows it. The map in the lower half is loaded when the screen opens and is left out
// if it cannot be made; the arrow and the distance never wait for it. Works with no connection.
import { computed, defineAsyncComponent, onBeforeUnmount, onErrorCaptured, onMounted, ref, watch } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { PlaceActions } from '~/lib/place/actions'
import type { ActionPlace } from '~/lib/place/actions'
import { copyText } from '~/lib/place/clipboard'
import { useCardData } from '~/lib/place/useCardData'
import { WayThrottle, wayView } from '~/lib/place/way'
import { useAccountAccess } from '~/lib/account/access'
import { openLogVisit } from '~/lib/reports/openLog'
import type { WayView } from '~/lib/place/way'
import { useLocationStore } from '~/stores/location'
import { useMarksStore } from '~/stores/marks'
import { useUiStore } from '~/stores/ui'
import WhichWayView from './WhichWayView.vue'
import type { LayerLook } from '~/lib/map/pinLook'

// Its own chunk, as Leaflet's map layers are: a failure to load it leaves the screen without the map, nothing more.
const WayMap = defineAsyncComponent({ loader: () => import('./WayMap.vue'), onError: (_e, _retry, fail) => fail() })

const props = defineProps<{
  placeId?: string
  layerKey?: string
  /** A place the person added that the public data does not hold (new-places.md 2.6): where it is; no marks or Log a visit. */
  own?: { name: string; lat5: number; lon5: number; layerKey: string }
}>()
const emit = defineEmits<{ close: [] }>()

const id = computed(() => props.placeId ?? props.layerKey ?? '')
const { clock, links, haptics, log } = useServices()
const ui = useUiStore()
const marks = useMarksStore()
const location = useLocationStore()
const data = useCardData(() => id.value)
const wayTarget = computed(() => (props.own ? { ...props.own, approx: false } : data.target.value))

// ---- the position: watch while open, and stop only what this screen started -------------------------------------
const startedHere = ref(false)
const openedAt = clock.now()
const nowMs = ref(openedAt)
let tick: (() => void) | null = null
let wake: { release(): Promise<void> } | null = null

async function begin(): Promise<void> {
  await location.refreshPermission()
  if (location.permission === 'prompt') {
    // The explanation first (S-04), then the system's own question; on an iPhone that question at once (I-100).
    const answer = location.asksPlainly() ? 'confirm' : await ui.confirm({
      title: t('loc.explain_title'),
      body: t('loc.explain_body'),
      confirmLabel: t('loc.explain_allow'),
      cancelLabel: t('loc.explain_later'),
    })
    if (answer === 'confirm') await location.request()
  }
  if (location.permission === 'granted' && !location.watching) {
    location.start()
    startedHere.value = true
  }
}

onMounted(() => {
  void begin()
  tick = clock.every(1000, () => (nowMs.value = clock.now()))
  const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }
  void nav.wakeLock?.request('screen').then((w) => (wake = w), () => {})
})
onBeforeUnmount(() => {
  tick?.()
  if (startedHere.value) location.stop()
  void wake?.release()
})

// ---- the view ------------------------------------------------------------------------------------------------------
/**
 * The heading with the compass's own accuracy. A compass that says it is unreliable is not used for the arrow
 * (headingDeg is null then), but still reaches wayView so the screen asks for the figure of eight.
 */
function headingInput(): { deg: number; accuracy: 'high' | 'medium' | 'low' | 'unreliable' } | null {
  const acc = location.compassAccuracy
  if (location.headingDeg === null) return acc === 'unreliable' ? { deg: 0, accuracy: 'unreliable' } : null
  // A heading with no compass reading behind it is the direction of travel, which is not "unsure".
  return { deg: location.headingDeg, accuracy: acc ?? 'high' }
}

// ---- the map -------------------------------------------------------------------------------------------------------
const mapFailed = ref(false)
onErrorCaptured((e) => {
  // Only the map can throw from below here; the rest of the screen goes on without it.
  mapFailed.value = true
  log.warn('way', 'the map was left out', { error: e instanceof Error ? e.message : String(e) })
  return false
})
const mapPlace = computed(() => {
  const target = wayTarget.value
  return target === null ? null : { lat: target.lat5 / 1e5, lon: target.lon5 / 1e5 }
})
const look = computed<LayerLook>(() => {
  const layer = data.source.value?.layers().find((l) => l.key === wayTarget.value?.layerKey)
  return { idx: layer?.idx ?? 0, colour: layer?.color ?? 'var(--sand)', ink: layer?.ink ?? 'var(--on-sand)', icon: layer?.icon || 'star' }
})

const throttle = new WayThrottle()
const view = computed<WayView>(() => {
  const target = wayTarget.value
  const fix = location.fix
  return wayView({
    // A person who said "Not now" to the explainer sees the words for location being off.
    permission: location.permission === 'granted' || location.permission === 'approximate' ? location.permission : 'denied',
    phoneOff: location.status === 'off',
    // Until the place has been read there is nothing to measure to: it is not at 0, 0.
    fix: fix && target ? { lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM } : null,
    heading: headingInput(),
    waitedMs: nowMs.value - openedAt,
    compassWaitedMs: nowMs.value - openedAt,
    place: target ? { lat5: target.lat5, lon5: target.lon5, approx: target.approx } : { lat5: 0, lon5: 0, approx: false },
    units: data.source.value?.units() ?? 'mi',
  })
})

/**
 * The distance, the direction word and the GPS figure change at most every 2 seconds. The arrow, the notes and
 * arrival are live: the arrow turns as the person turns, and "You are here." does not wait.
 */
const shown = computed<WayView>(() => {
  const v = view.value
  if (v.state !== 'fix') return v
  const held = throttle.visible(nowMs.value, v)
  return { ...v, distanceM: held.distanceM, distanceText: held.distanceText, directionWord: held.directionWord, accuracyM: held.accuracyM }
})

const announcement = ref('')
watch(
  () => [nowMs.value, view.value] as const,
  ([now, v]) => {
    const target = wayTarget.value
    if (!target || v.state !== 'fix' || v.distanceM === null) return
    if (throttle.announce(now, v)) announcement.value = t('way.distance_sr', { name: target.name, distance: v.distanceText, direction: v.directionWord })
  },
)

// One buzz when the person arrives (the words are the visible equivalent).
watch(
  () => view.value.arrived,
  (now, was) => {
    if (now && !was) haptics.buzz('success')
  },
)

// ---- the buttons ---------------------------------------------------------------------------------------------------
const visited = computed(() => marks.visited.has(id.value))
const place = computed<ActionPlace | null>(() => {
  const target = wayTarget.value
  if (props.own && target) return { snap: { placeId: id.value, name: target.name, layer: target.layerKey, lat5: target.lat5, lon5: target.lon5 }, moreUrl: null }
  const m = data.model.value
  if (!target || !m) return null
  return { snap: { placeId: m.id, name: target.name, layer: target.layerKey, lat5: target.lat5, lon5: target.lon5 }, moreUrl: m.moreUrl }
})
const access = useAccountAccess()
const actions = new PlaceActions({
  marks,
  account: { canWrite: () => access.canWrite.value, requireSignIn: (reason) => access.requireSignIn(reason) },
  toast: (text, action) => ui.toast(text, action),
  links,
  haptics,
  copy: (text) => copyText(text),
  online: () => data.online.value,
  // Not offered here since 28 December 2026: the screen has its own map (S-10).
  showOnMap: () => undefined,
  closeCard: () => {
    // Leaves both this layer and the card beneath, so the map is what is left.
    ui.closeLayer(LAYER.WAY, id.value)
    ui.closeLayer(LAYER.CARD, id.value)
  },
})
function run(f: (p: ActionPlace) => unknown): void {
  const p = place.value
  if (p !== null) void f(p)
}

// On arrival, "Mark as visited" is the first button (ux.md S-10, decision I-70): it marks today and opens the visit flow over
// this layer, which closes back to it. Already visited, "Edit my visit" opens the visit to be changed (S-12b).
function visitFlow(flow: 'visit' | 'edit' = 'visit'): void {
  const target = data.target.value
  if (target === null) {
    void openLogVisit(ui, { placeId: id.value, flow }, access)
    return
  }
  void openLogVisit(
    ui,
    { placeId: id.value, place: { id: id.value, layer: target.layerKey, name: target.name, pos: [target.lat5 / 1e5, target.lon5 / 1e5], approx: target.approx }, flow },
    access,
  )
}
async function markThenFlow(p: ActionPlace): Promise<void> {
  if (await actions.visit(p, marks.today(), { quiet: true })) visitFlow()
}
</script>

<template>
  <WhichWayView
    :name="wayTarget?.name ?? ''"
    :view="shown"
    :heading="location.headingDeg"
    :announcement="announcement"
    :visited="visited"
    :no-marks="!!own"
    @back="emit('close')"
    @directions="run((p) => actions.directions(p))"
    :can-log="!own"
    @visit="run((p) => (own ? actions.visit(p, marks.today()) : markThenFlow(p)))"
    @log="visitFlow('edit')"
  >
    <template v-if="mapPlace && !mapFailed" #map>
      <WayMap
        :place="mapPlace"
        :look="look"
        :name="wayTarget?.name ?? ''"
        :fix="location.fix"
        :heading="location.headingDeg"
        @failed="mapFailed = true"
      />
    </template>
  </WhichWayView>
</template>
