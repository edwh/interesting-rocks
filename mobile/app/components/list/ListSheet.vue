<script setup lang="ts">
// The list layer (ux.md S-07): what is in view, what matches a search, what is near a start point or on the wishlist.
// The sheet is a container: it reads the filters and the browse seam, gives the list its rows and turns its events
// into store calls. The rules (modes, order, headings, words) are in lib/list. It draws nothing while it is closed.
import { computed, inject, ref, watch } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { fmtNumber } from '@rocks/core/format'
import { t, tParts } from '@rocks/core/text'
import BottomSheet from '~/components/ui/BottomSheet.vue'
import type { SheetSnap } from '~/components/ui/BottomSheet.vue'
import Spinner from '~/components/ui/Spinner.vue'
import SearchBox from '~/components/search/SearchBox.vue'
import { useServices } from '~/composables/useServices'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { useBrowseStore } from '~/lib/list/browse'
import { startAddPlace } from '~/lib/places/addPlace'
import { shareGpx } from '~/lib/list/gpx'
import { useList } from '~/lib/list/useList'
import { moveForRow } from '~/lib/list/view'
import type { ViewMove } from '~/lib/list/view'
import { useFiltersStore } from '~/stores/filters'
import { useUiStore } from '~/stores/ui'
import EmptyState from './EmptyState.vue'
import ListBody from './ListBody.vue'
import NearChips from './NearChips.vue'

defineProps<{ layerKey?: string }>()
const emit = defineEmits<{ close: [] }>()

const { clock, files, log, prefs } = useServices()
const ui = useUiStore()
const browse = useBrowseStore()
const filters = useFiltersStore()

function move(m: ViewMove): void {
  const map = browse.source?.map
  if (!map) return
  if (m.kind === 'fly') map.flyTo(m.point, m.minZoom)
  else map.fit(m.bounds, { padding: m.padding, maxZoom: m.maxZoom })
}
const list = useList({ onMove: move })

const snap = ref<SheetSnap>('half')
const progress = computed(() => {
  const p = list.result.value?.progress
  return p ? tParts('list.progress', { n: fmtNumber(p.done), m: fmtNumber(p.total) }, ['n']) : null
})
const chips = computed(() => list.model.value?.strip ?? null)
const hasFix = computed(() => browse.source?.position() != null)
const showNearMe = computed(() => hasFix.value && filters.filters.near.mode === 'off')
const empty = computed(() => list.status.value === 'ready' && list.model.value !== null && list.model.value.count === 0)

// Screen readers hear the count line once it has settled, a second after the last change (S-07).
const announced = ref('')
let cancelAnnounce: (() => void) | null = null
watch(
  () => list.line.value,
  (line) => {
    cancelAnnounce?.()
    cancelAnnounce = clock.after(1000, () => {
      announced.value = line
    })
  },
)

function open(id: string): void {
  const p = list.result.value?.places.find((x) => x.id === id)
  if (p) move(moveForRow(p))
  // A sheet replaces any other sheet, so the card opening closes the list (D-UX-11).
  ui.openLayer(LAYER.CARD, { key: id, props: { placeId: id } })
}

function toggle(key: string, on: boolean): void {
  const layer = browse.source?.layers().find((l) => l.key === key)
  if (!layer) return
  if (on) filters.setLayer(key, true)
  else filters.layerOffFromList(key, layer.name)
}

function onSearch(text: string): void {
  filters.setSearch(text)
}

// Add a place (new-places.md 2.1 c): in view and near modes, under the empty words and at the foot of the list, while the
// server has adding places switched on.
const access = inject(ACCOUNT_ACCESS_KEY, null)
const addLine = computed(() => {
  const mode = list.result.value?.mode
  return access !== null && access.placesOn.value && list.status.value === 'ready' && (mode === 'view' || mode === 'near')
})
function addPlace(): void {
  emit('close')
  if (access !== null) void startAddPlace({ ui, access, prefs })
}

const sharing = ref(false)
async function share(): Promise<void> {
  const s = browse.source
  const store = s?.places()
  const r = list.result.value
  if (!s || !store || !r || sharing.value) return
  sharing.value = true
  try {
    await shareGpx(files, store, {
      places: r.places, layers: s.layers(), visited: s.visited(), wantedOnly: filters.filters.wantedOnly, nowMs: clock.now(), siteUrl: s.siteUrl(),
    })
  } catch (e) {
    log.warn('list', 'the GPX file could not be made', { error: String(e) })
    ui.toast(t('list.gpx_failed'))
  } finally {
    sharing.value = false
  }
}
</script>

<template>
  <BottomSheet :title="t('list.title')" :snap="snap" testid="list" @close="emit('close')" @snap="(s) => (snap = s)">
    <div class="list" :class="`list-${snap}`" data-testid="list-content" :aria-busy="list.status.value === 'loading'">
      <p v-if="progress" class="progress" data-testid="list-progress" role="progressbar" aria-valuemin="0"
        :aria-valuemax="list.result.value?.progress?.total ?? 0" :aria-valuenow="list.result.value?.progress?.done ?? 0"
        :aria-valuetext="progress.map((p) => p.text).join('')">
        <template v-for="(p, i) in progress" :key="i"><b v-if="p.bold">{{ p.text }}</b><template v-else>{{ p.text }}</template></template>
      </p>
      <SearchBox :model-value="filters.searchText" @search="onSearch" />
      <fieldset v-if="list.hasSearch.value" class="scope" data-testid="list-scope">
        <legend class="sr">{{ t('list.search_label') }}</legend>
        <label class="radio"><input type="radio" name="scope" value="shown" :checked="filters.searchScope === 'shown'" data-testid="list-scope-shown" @change="filters.setScope('shown')" />{{ t('list.scope_shown') }}</label>
        <label class="radio"><input type="radio" name="scope" value="everything" :checked="filters.searchScope === 'everything'" data-testid="list-scope-all" @change="filters.setScope('everything')" />{{ t('list.scope_all') }}</label>
      </fieldset>
      <p v-if="list.hiddenMore.value && filters.searchScope === 'shown'" class="hidden-more" data-testid="list-hidden-more">
        {{ list.hiddenMore.value }}
        <button type="button" class="link" data-testid="list-hidden-show" @click="filters.setScope('everything')">{{ t('list.hidden_show') }}</button>
      </p>
      <div class="line-row">
        <p class="line" data-testid="list-count">{{ list.line.value }}</p>
        <button v-if="showNearMe" type="button" class="chip" data-testid="list-near-me" @click="filters.setNearMe()">{{ t('list.near_me') }}</button>
        <button type="button" class="chip" data-testid="list-gpx" :disabled="!list.result.value || list.result.value.places.length === 0 || sharing" @click="share">
          {{ sharing ? t('list.gpx_busy') : t('list.gpx') }}
        </button>
      </div>
      <p v-if="list.partial.value" class="hidden-more" data-testid="list-partial">{{ list.partial.value }}</p>
      <p class="sr" role="status" aria-live="polite" data-testid="list-announce">{{ announced }}</p>
      <NearChips v-if="chips" :chips="chips" @toggle="toggle" />

      <EmptyState v-if="list.status.value === 'error'" kind="error" :message="t('list.error')" :action-label="t('list.retry')" @action="list.refresh()" />
      <div v-else-if="list.status.value === 'loading' && (list.slow.value || !list.result.value)" class="loading" data-testid="list-loading" role="status">
        <Spinner />
        <span class="sr">{{ t('list.loading') }}</span>
        <span v-for="i in 5" :key="i" class="bar" aria-hidden="true" />
      </div>
      <EmptyState v-else-if="empty" :message="list.empty.value" />
      <ListBody
        v-else-if="list.model.value" :items="list.model.value.items"
        @open="open" @toggle="toggle" @visible="(ns) => list.wantExtras(ns.filter((n) => n >= 0))"
      />
      <button v-if="addLine" type="button" class="add-missing" data-testid="list-add-missing" @click="addPlace">{{ t('list.add_missing') }}</button>
    </div>
  </BottomSheet>
</template>

<style scoped>
.list { display: flex; flex-direction: column; gap: var(--s-3); min-height: 0; overflow-y: auto; margin: 0 calc(-1 * var(--page-pad)); padding: 0 var(--page-pad); }
.list-half { height: 52dvh; }
.list-full { height: calc(100dvh - var(--safe-top) - 8rem - var(--ad-slot-h, 0px)); }
/* A side panel on a wide window (ux.md 1.5) has no half and full height: the list takes the panel's whole height. */
.sheet-side .list { height: 100%; }
.list > :deep(.body) { margin: 0 calc(-1 * var(--page-pad)); }
.progress { margin: 0; font-size: var(--fs-small); }
.scope { border: 0; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-6); }
.radio { display: inline-flex; align-items: center; gap: var(--s-3); min-height: var(--target); }
.hidden-more { margin: 0; font-size: var(--fs-small); color: var(--muted); }
.link { min-height: var(--target); padding: 0 var(--s-3); border: 0; background: transparent; color: var(--sand); font: inherit; text-decoration: underline; }
.line-row { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-3); }
.line { flex: 1; margin: 0; font-size: var(--fs-small); min-width: 8rem; }
.chip { min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-pill); background: var(--panel); color: var(--ink); font: inherit; font-size: var(--fs-small); }
.chip:disabled { color: var(--muted); border-color: var(--rule); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.loading { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-5) 0; }
.bar { display: block; height: 2.5rem; border-radius: var(--r-ctl); background: var(--rule); }
.add-missing {
  flex: none; min-height: var(--target); margin: 0 0 var(--s-3); padding: 0 var(--s-3); border: 0; background: transparent;
  color: var(--ink); font: inherit; text-decoration: underline; text-align: center;
}
</style>
