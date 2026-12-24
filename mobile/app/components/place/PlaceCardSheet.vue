<script setup lang="ts">
// The place card layer (ux.md S-08, container). It reads the place, gives `PlaceCard` its props and turns its events
// into store and port calls. The layer host mounts it with the `placeId` given to `openLayer` (or the layer key).
import { computed, ref } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { PlaceActions } from '~/lib/place/actions'
import type { ActionPlace } from '~/lib/place/actions'
import { copyText } from '~/lib/place/clipboard'
import { useCardData } from '~/lib/place/useCardData'
import { usePeoplePhotos } from '~/lib/photos/usePeoplePhotos'
import { useMarksStore } from '~/stores/marks'
import { useFiltersStore } from '~/stores/filters'
import { chooseDirections } from '~/lib/place/directions'
import { layerMidSentence } from '~/lib/place/hide'
import { useUiStore } from '~/stores/ui'
import BottomSheet from '~/components/ui/BottomSheet.vue'
import type { SheetSnap } from '~/components/ui/BottomSheet.vue'
import CardCommunity from '~/components/reports/CardCommunity.vue'
import CardLogButton from '~/components/reports/CardLogButton.vue'
import CardMyReports from '~/components/reports/CardMyReports.vue'
import CardComments from '~/components/comments/CardComments.vue'
import type { CommentPlace } from '~/lib/comments/addComment'
import { useAccountAccess } from '~/lib/account/access'
import { openLogVisit, type LogPlace } from '~/lib/reports/openLog'
import { useDataStore } from '~/stores/data'
import { isAddedPlace, placeStatus, proposalIdOfPlace } from '@rocks/core/proposals'
import MyPlaceSheet from '~/components/places/MyPlaceSheet.vue'
import { useMyPlacesStore } from '~/stores/myPlaces'
import PlaceCard from './PlaceCard.vue'

const props = defineProps<{ placeId?: string; layerKey?: string }>()
const emit = defineEmits<{ close: [] }>()

const id = computed(() => props.placeId ?? props.layerKey ?? '')
const ui = useUiStore()
const marks = useMarksStore()
const { links, haptics, share } = useServices()
const data = useCardData(() => id.value)

const snap = ref<SheetSnap>('half')
const title = computed(() => data.model.value?.name ?? t('common.loading'))

// People's accepted photos join the photo block after the data's own (photos.md section 7), only online and while photos are
// on; the card also sends the reports of photos made with no connection.
const people = usePeoplePhotos({ placeId: () => id.value, placeName: () => data.model.value?.name ?? '', online: () => data.online.value, sendQueued: true })
const model = computed(() => {
  const m = data.model.value
  if (m === null || m.removed || people.photos.value.length === 0) return m
  return { ...m, photos: [...m.photos, ...people.photos.value] }
})

/** What an action needs of this place: what to save and where More info goes. */
const place = computed<ActionPlace | null>(() => {
  const m = data.model.value
  const target = data.target.value
  if (m === null) return null
  const fromMark = marks.visited.get(id.value)?.snap ?? marks.wanted.get(id.value)?.snap
  return {
    snap: {
      placeId: m.id,
      name: m.name,
      layer: target?.layerKey ?? fromMark?.layer ?? '',
      lat5: target?.lat5 ?? fromMark?.lat5 ?? 0,
      lon5: target?.lon5 ?? fromMark?.lon5 ?? 0,
    },
    moreUrl: m.moreUrl,
  }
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
  // The card has no Show on map since 24 December 2026 (the map is in view above or beside it); Which way? keeps its own.
  showOnMap: () => {},
  closeCard: () => {},
  share,
  siteUrl: () => data.source.value?.siteUrl() ?? '',
})

/** The visit flow (decision I-70): photos, then more info, then the report that every visit sends. */
function openVisitFlow(): void {
  void openLogVisit(ui, logPlace.value ? { placeId: id.value, place: logPlace.value, flow: 'visit' } : { placeId: id.value, flow: 'visit' }, access)
}
/** "Mark as visited": today's mark, then the visit flow over the card. */
async function markThenFlow(p: ActionPlace): Promise<void> {
  if (await actions.visit(p, data.today.value, { quiet: true })) openVisitFlow()
}

function withPlace(run: (p: ActionPlace) => unknown): void {
  const p = place.value
  if (p !== null) void run(p)
}

// ---- milestone 4: the report parts in the card's seams (components/reports/) ----
const dataStore = useDataStore()
/** The place as Log a visit needs it; null until it is read. */
const logPlace = computed<LogPlace | null>(() => {
  const tg = data.target.value
  if (tg === null) return null
  const p: LogPlace = { id: id.value, layer: tg.layerKey, name: tg.name, pos: [tg.lat5 / 1e5, tg.lon5 / 1e5], approx: tg.approx }
  if (dataStore.dataVersion !== '') p.dataVersion = dataStore.dataVersion
  return p
})
/** The place as Add a comment needs it (comments.md 4.2, E45's place); null until it is read. */
const commentPlace = computed<CommentPlace | null>(() => {
  const p = logPlace.value
  return p === null ? null : { id: p.id, layer: p.layer, name: p.name, pos: p.pos }
})
// Choosing a position on the map: the card steps aside so the cross is over the map (the layer host and useModalFocus do
// it for every layer under pick mode, review 7).

// ---- places added through the app (new-places.md 2.6, 3.4 and 5.4) ----
// One of the person's own that the public data does not hold has a card of its own (MyPlaceSheet); a public place whose id
// starts ir- says it was added through the app, and by this person when it was theirs.
const myPlaces = useMyPlacesStore()
const ownId = computed(() => proposalIdOfPlace(id.value))
if (ownId.value !== null) void myPlaces.bind(access)
const ownRow = computed(() => (ownId.value === null ? null : myPlaces.find(ownId.value)))
const showOwn = computed(() => ownRow.value !== null && placeStatus(ownRow.value)?.square === true)
/** Until the person's own places are read, an ir- place not in the data is not yet called removed. */
const loadingOwn = computed(() => ownId.value !== null && !myPlaces.ready && data.state.value !== 'ready')
const added = computed(() => (!isAddedPlace(id.value) ? null : ownRow.value !== null ? 'mine' : 'app'))

// ---- Hide this layer (ux.md S-08, Hide) ----
const filters = useFiltersStore()
const cardLayer = computed(() => {
  const key = data.target.value?.layerKey
  return key ? (data.source.value?.layers().find((l) => l.key === key) ?? null) : null
})
const hideLabel = computed(() => {
  const l = cardLayer.value
  return l && filters.layerOn(l) ? t('card.hide', { layer: layerMidSentence(l.name) }) : null
})
/** Switches the place's layer off with Undo, as the list heading's switch does, and closes the card. */
function hideLayer(): void {
  const l = cardLayer.value
  if (!l) return
  filters.layerOffFromList(l.key, l.name)
  emit('close')
}

/** Directions: Which way? or the maps app, asked in a dialog over the card. */
async function directions(): Promise<void> {
  const choice = await chooseDirections(ui)
  if (choice === 'way') openWay()
  else if (choice === 'maps') withPlace((p) => actions.directions(p))
}

function openWay(): void {
  ui.openLayer(LAYER.WAY, { key: id.value, props: { placeId: id.value } })
}
function openPhotos(index: number): void {
  ui.openLayer(LAYER.VIEWER, { key: id.value, props: { placeId: id.value, index } })
}
</script>

<template>
  <MyPlaceSheet v-if="showOwn && ownId" :client-id="ownId" @close="emit('close')" />
  <BottomSheet v-else :title="title" :snap="snap" testid="card" @close="emit('close')" @snap="snap = $event">
    <p v-if="data.state.value === 'loading' || loadingOwn" class="loading" data-testid="card-loading">{{ t('common.loading') }}</p>
    <PlaceCard
      v-else-if="model"
      :model="model"
      :added="added"
      :chip="data.chip.value"
      :today="data.today.value"
      :marks-note="access.canWrite.value ? null : access.configured.value ? 'signin' : 'noserver'"
      @visit="(_i, date) => withPlace((p) => actions.visit(p, date))"
      @mark="withPlace(markThenFlow)"
      @visit-more="openVisitFlow"
      @want="(_i, on) => withPlace((p) => actions.want(p, on))"
      :hide-label="hideLabel"
      @directions="directions"
      @more="withPlace((p) => actions.more(p))"
      @copy-coordinates="(text) => void actions.copyCoordinates(text)"
      @hide="hideLayer"
      @open-way="openWay"
      @open-photos="openPhotos"
    >
      <template #community><CardCommunity v-if="!model.removed" :place-id="id" /></template>
      <template #comments>
        <CardComments v-if="!model.removed" :place-id="id" :place="commentPlace" :online="data.online.value" @reveal="snap = 'full'" />
      </template>
      <template #log><CardLogButton v-if="!model.removed" :place-id="id" :place="logPlace" /></template>
      <template #mine><CardMyReports :place-id="id" /></template>
    </PlaceCard>
  </BottomSheet>
</template>

<style scoped>
.loading { margin: var(--s-6) 0; color: var(--muted); }
</style>
