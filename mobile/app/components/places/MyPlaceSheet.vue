<script setup lang="ts">
// The card sheet of a place the person added (LAYER.CARD with the place id `ir-` and the client id; PlaceCardSheet draws this
// while the public data does not hold it): reads the row from the store, asks the server for news of it when it opens
// (new-places.md 3.2), and turns the card's buttons into calls. Remove asks with the body for the row's state and removes it
// through the outbox (gone from this phone at once, from the server by the next run); Send again goes through the agreement
// and adds the place again with a new id, then removes the failed row.
import { computed, onMounted, ref } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { chooseDirections } from '~/lib/place/directions'
import { proposalPlaceId, removeBody } from '@rocks/core/proposals'
import { newReportId, reasonWords } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import BottomSheet from '~/components/ui/BottomSheet.vue'
import type { SheetSnap } from '~/components/ui/BottomSheet.vue'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { nativePlatform } from '~/lib/adapters/env'
import { useBrowseStore } from '~/lib/list/browse'
import { distanceChip } from '~/lib/place/card-model'
import { copyText } from '~/lib/place/clipboard'
import { askPlaceAgreement } from '~/lib/places/addPlace'
import { myPlaceCard, resendInput } from '~/lib/places/card'
import { formatLatLon } from '@rocks/core/places'
import { useLocationStore } from '~/stores/location'
import { useMyPlacesStore } from '~/stores/myPlaces'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import MyPlaceCard from './MyPlaceCard.vue'

const props = defineProps<{ clientId: string }>()
const emit = defineEmits<{ close: [] }>()

const { clock, links, log, config } = useServices()
const access = useAccountAccess()
const ui = useUiStore()
const browse = useBrowseStore()
const location = useLocationStore()
const settings = useSettingsStore()
const myPlaces = useMyPlacesStore()

const snap = ref<SheetSnap>('half')
const busy = ref(false)
const row = computed(() => myPlaces.find(props.clientId))
const view = computed(() => (row.value === null ? null : myPlaceCard(row.value, browse.source?.layers() ?? [], (ms) => clock.offsetMinutes(ms))))
const chip = computed(() => (view.value === null ? null : distanceChip(location.fix, view.value, settings.units)))
const placeId = computed(() => proposalPlaceId(props.clientId))

onMounted(() => access.places?.askForNews())

function way(): void {
  const v = view.value
  if (v === null) return
  ui.openLayer(LAYER.WAY, { key: placeId.value, props: { placeId: placeId.value, own: { name: v.name, lat5: v.lat5, lon5: v.lon5, layerKey: v.layerKey ?? '' } } })
}
/** Directions: Which way? or the maps app, asked in a dialog over the card (ux.md S-08, Directions). */
async function directions(): Promise<void> {
  const choice = await chooseDirections(ui)
  if (choice === 'way') way()
  else if (choice === 'maps') await mapsApp()
}
async function mapsApp(): Promise<void> {
  const v = view.value
  if (v === null) return
  const c = formatLatLon(v.lat5, v.lon5)
  try {
    await links.directions({ lat: Number(c.lat), lon: Number(c.lon), name: v.name })
  } catch {
    await copyText(`${c.lat}, ${c.lon}`)
    ui.toast(t('card.dir_none'))
  }
}

async function remove(): Promise<void> {
  const r = row.value
  const outbox = access.places
  if (r === null || outbox === null || busy.value) return
  const a = await ui.confirm({
    title: t('place_mine.remove_title'),
    body: t(removeBody(r)),
    confirmLabel: t('place_mine.remove_yes'),
    cancelLabel: t('place_mine.remove_no'),
    destructive: true,
  })
  if (a !== 'confirm') return
  busy.value = true
  try {
    await outbox.remove(r.clientId)
    ui.toast(t('place_mine.removed'))
    emit('close')
    void myPlaces.refresh()
  } catch (e) {
    log.warn('places', 'a place could not be removed', { error: e instanceof Error ? e.name : 'error' })
    ui.toast(t('error.unknown'))
  } finally {
    busy.value = false
  }
}

async function sendAgain(): Promise<void> {
  const r = row.value
  const outbox = access.places
  if (r === null || outbox === null || busy.value) return
  busy.value = true
  try {
    // the rules changed: the agreement is asked first, and the place goes again under a new id
    const agreement = await askPlaceAgreement(ui)
    if (agreement === null) return
    const input = resendInput(r, { id: newReportId(clock.now(), Math.random), agreement, client: { app: config.version, platform: nativePlatform() } })
    const res = input === null ? null : await outbox.add(input)
    if (res === null || !res.ok) {
      ui.toast(t('propose.err.invalid', { reason: reasonWords(res?.reason ?? 'bad_request') }))
      return
    }
    await outbox.remove(r.clientId)
    emit('close')
    ui.toast(t('propose.saved'))
    void myPlaces.refresh()
  } catch (e) {
    log.warn('places', 'a place could not be sent again', { error: e instanceof Error ? e.name : 'error' })
    ui.toast(t('error.unknown'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <BottomSheet :title="view?.name ?? t('common.loading')" :snap="snap" testid="card" @close="emit('close')" @snap="snap = $event">
    <MyPlaceCard v-if="view" :view="view" :chip="chip" :busy="busy" @way="way" @directions="directions" @remove="remove" @send-again="sendAgain" />
    <p v-else class="loading" data-testid="card-loading">{{ t('common.loading') }}</p>
  </BottomSheet>
</template>

<style scoped>
.loading { margin: var(--s-6) 0; color: var(--muted); }
</style>
