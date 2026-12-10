<script setup lang="ts">
// Your places (ux.md S-11, container): reads the marks and the places still in the map, makes the rows, and turns the
// events into calls. Going to another screen (back, open a place, show on the map) is for the page, which emits.
import { computed, ref, shallowRef, watch } from 'vue'
import { t } from '@rocks/core/text'
import type { PlaceRow } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { useBrowseStore } from '~/lib/list/browse'
import { shareGpx } from '~/lib/list/gpx'
import type { ListPlace } from '~/lib/list/model'
import { keptLine, yourPlaceRows } from '~/lib/place/your-places'
import type { YourList } from '~/lib/place/your-places'
import { useFiltersStore } from '~/stores/filters'
import { useLocationStore } from '~/stores/location'
import { useMarksStore } from '~/stores/marks'
import { useUiStore } from '~/stores/ui'
import { useMyPlacesStore } from '~/stores/myPlaces'
import { addedRows } from '~/lib/places/rows'
import YourPlaces from './YourPlaces.vue'

const props = withDefaults(defineProps<{ initialTab?: YourList }>(), { initialTab: 'visited' })
const emit = defineEmits<{ back: []; 'open-place': [id: string]; 'show-on-map': []; 'add-place': [] }>()

const { clock, files, log } = useServices()
const browse = useBrowseStore()
const marks = useMarksStore()
const filters = useFiltersStore()
const location = useLocationStore()
const ui = useUiStore()

const tab = ref<YourList>(props.initialTab)

// The places of both lists that the map still has, read again when the marks change or the database is replaced.
const inMap = shallowRef<ReadonlyMap<string, PlaceRow> | null>(null)
let seq = 0
async function readPresence(): Promise<void> {
  const mine = ++seq
  const places = browse.source?.places() ?? null
  if (places === null) {
    inMap.value = null
    return
  }
  const ids = [...new Set([...marks.visited.keys(), ...marks.wanted.keys()])]
  try {
    const rows = ids.length === 0 ? [] : await places.byIds(ids)
    if (mine === seq) inMap.value = new Map(rows.map((r) => [r.id, r]))
  } catch (e) {
    log.warn('place', 'saved places could not be checked against the map', { error: e instanceof Error ? e.message : String(e) })
    if (mine === seq) inMap.value = null
  }
}
watch([() => marks.revision, () => browse.source, () => browse.source?.dataVersion()], () => void readPresence(), { immediate: true })

const rows = computed(() => {
  const source = browse.source
  const layers = source?.layers() ?? []
  const here = inMap.value
  const ctx = {
    present: here === null ? null : new Set(here.keys()),
    layerName: (key: string) => layers.find((l) => l.key === key)?.name ?? null,
    placeLine: (id: string) => here?.get(id)?.place ?? null,
    fix: location.fix ? { lat: location.fix.lat, lon: location.fix.lon } : null,
    units: source?.units() ?? 'mi',
  }
  return {
    visited: yourPlaceRows('visited', marks.visited, ctx),
    wanted: yourPlaceRows('wanted', marks.wanted, ctx),
  }
})

// Marking needs an account (I-25): signed out the page says what one gives; the lists are shown either way.
const access = useAccountAccess()
const kept = computed(() => keptLine({ signedIn: access.signedIn.value, waiting: false }))
const account = computed(() => (access.canWrite.value ? null : access.configured.value ? 'signin' : 'noserver'))
function signIn(): void {
  void access.requireSignIn('places')
}

// The places the person added (new-places.md 2.1 b and 2.6): a third tab while places are on or any were added; opening it
// asks the server for news of them (at most once in ten minutes).
const myPlaces = useMyPlacesStore()
void myPlaces.bind(access)
const added = computed(() => (access.placesOn.value || myPlaces.rows.length > 0 ? addedRows(myPlaces.rows, browse.source?.layers() ?? []) : null))
function chooseTab(next: YourList): void {
  tab.value = next
  if (next === 'added') access.places?.askForNews()
}
if (tab.value === 'added') access.places?.askForNews()

function showOnMap(): void {
  filters.setWantedOnly(true)
  emit('show-on-map')
}

const sharing = ref(false)
async function share(which: YourList): Promise<void> {
  const source = browse.source
  const places = source?.places() ?? null
  const here = inMap.value
  if (!source || !places || !here || sharing.value) return
  sharing.value = true
  try {
    // Places that left the map have no card to read, so the file holds the ones the map still has.
    const list = (which === 'visited' ? rows.value.visited : rows.value.wanted).flatMap((r) => (here.get(r.id) ? [here.get(r.id) as ListPlace] : []))
    await shareGpx(files, places, {
      places: list,
      layers: source.layers(),
      visited: new Map([...marks.visited].map(([id, e]) => [id, e.on])),
      wantedOnly: which === 'wanted',
      nowMs: clock.now(),
      siteUrl: source.siteUrl(),
    })
  } catch (e) {
    log.warn('place', 'the GPX file could not be made', { error: e instanceof Error ? e.message : String(e) })
    ui.toast(t('list.gpx_failed'))
  } finally {
    sharing.value = false
  }
}
</script>

<template>
  <YourPlaces
    :tab="tab"
    :visited="rows.visited"
    :wanted="rows.wanted"
    :kept="kept"
    :account="account"
    :added="added"
    :can-add="access.placesOn.value"
    @back="emit('back')"
    @sign-in="signIn"
    @tab="chooseTab"
    @add-place="emit('add-place')"
    @open-place="emit('open-place', $event)"
    @show-on-map="showOnMap"
    @share-gpx="share"
  />
</template>
