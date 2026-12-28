<script setup lang="ts">
// The map screen (ux.md S-03): the map fills the screen and everything else sits over it. Only markup here: the
// wiring is lib/list/useMapScreen, the sheets (Menu, Layers and filters, List) are drawn by the layer host.
import { computed, onMounted } from 'vue'
import { parseSearch } from '@rocks/core/filters'
import MapView from '~/components/map/MapView.vue'
import MapControls from '~/components/menu/MapControls.vue'
import MapPills from '~/components/menu/MapPills.vue'
import MapTopBar from '~/components/menu/MapTopBar.vue'
import FromBar from '~/components/near/FromBar.vue'
import { useAlertsChrome } from '~/composables/useAlertsChrome'
import { useMapScreen } from '~/lib/list/useMapScreen'
import { useLayoutStore } from '~/stores/layout'
import { useUiStore } from '~/stores/ui'

const screen = useMapScreen()
const alertsChrome = useAlertsChrome()
const { filters, near } = screen

const searchActive = computed(() => parseSearch(filters.searchText) !== null)
// While the suggestions of the search field are open, the map's controls are hidden: drawn over the results they hid
// the lower rows and, with the keyboard up, the row that looks the text up as a town or postcode.
const ui = useUiStore()
const suggesting = computed(() => ui.has('suggest', 'from'))
// On a phone an open sheet leaves a strip of map above it, where a tap closes the sheet: nothing that looks like a button may
// stand there, for a tap on it does something else (Edward, 28 December 2026: "stop button on map didn't register click").
// With a place's card open the strip is for the place's pin besides.
const layout = useLayoutStore()
const covered = computed(() => !layout.wide && ui.modalOpen)
onMounted(() => void screen.start())
</script>

<template>
  <div class="screen" data-testid="page-map">
    <MapView @select="screen.onSelect" @select-own="screen.onSelectOwn" @choose="screen.onChoose" @empty-tap="screen.onEmptyTap" />
    <div class="top">
      <MapTopBar @open-menu="screen.openMenu">
        <FromBar
          v-model:text="near.text.value"
          :near="near.near.value" :step-index="filters.filters.near.stepIndex" :units="near.units.value"
          :local="near.local.value" :hits="near.hits.value" :status="near.status.value" :online="near.online.value"
          @input="near.onInput" @pick-start="near.pick" @lookup="near.onLookup" @clear="near.onClear"
          @step="near.onStep" @commit="near.onCommit"
        />
      </MapTopBar>
      <div v-show="!covered" class="pills">
        <MapPills
          :exploring="alertsChrome.exploring.value" :can-start="alertsChrome.canStart?.value ?? false" :turning="alertsChrome.turning?.value ?? null"
          :offline="screen.offline.value" :search-text="searchActive ? filters.searchText : ''"
          :empty="screen.listCount.value === 0" :far="screen.farView.value" :overview-off="screen.overviewNotice.value"
          @start-exploring="alertsChrome.start?.()" @stop-exploring="alertsChrome.stop" @open-offline-info="screen.offlineInfo" @clear-search="screen.clearSearch" @dismiss-overview="screen.dismissOverview"
          @show-places="screen.showPlaces"
        />
      </div>
    </div>
    <MapControls
      v-show="!suggesting"
      :filters-count="filters.badge" :list-count="screen.listCount.value" :locate="screen.locate.value" :chip="screen.chip.value"
      @zoom-in="screen.zoomIn" @zoom-out="screen.zoomOut" @open-filters="screen.openFilters" @open-list="screen.openList" @locate="screen.onLocate"
    />
  </div>
</template>

<style scoped>
.screen { position: fixed; inset: 0; overflow: hidden; background: var(--map-bg); }
.top { position: absolute; top: 0; left: var(--cover-left, 0px); right: 0; z-index: 10; pointer-events: none; }
/* A wide window (ux.md 1.5): the search bar keeps clear of an open side panel and is no wider than a phone's would
   read well; an open side panel lies over the left safe area, so the map's own controls beside it need no room for it. */
.is-wide .top { right: auto; width: calc(100% - var(--cover-left, 0px)); max-width: calc(32rem + var(--safe-left)); }
.side-open .screen { --safe-left: 0px; }
.pills { padding: var(--s-3) calc(var(--s-5) + var(--safe-right)) 0 calc(var(--s-5) + var(--safe-left)); }
</style>
