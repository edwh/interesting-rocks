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
import { useUiStore } from '~/stores/ui'

const screen = useMapScreen()
const alertsChrome = useAlertsChrome()
const { filters, near } = screen

const searchActive = computed(() => parseSearch(filters.searchText) !== null)
// While the suggestions of the search field are open, the map's controls are hidden: drawn over the results they hid
// the lower rows and, with the keyboard up, the row that looks the text up as a town or postcode.
const ui = useUiStore()
const suggesting = computed(() => ui.has('suggest', 'from'))
onMounted(() => void screen.start())
</script>

<template>
  <div class="screen" data-testid="page-map">
    <MapView @select="screen.onSelect" @choose="screen.onChoose" @empty-tap="screen.onEmptyTap" />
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
      <div class="pills">
        <MapPills
          :exploring="alertsChrome.exploring.value" :offline="screen.offline.value" :search-text="searchActive ? filters.searchText : ''"
          :empty="screen.listCount.value === 0" :loading="false" :overview-off="false"
          @stop-exploring="alertsChrome.stop" @open-offline-info="screen.offlineInfo" @clear-search="screen.clearSearch"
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
.top { position: absolute; top: 0; left: 0; right: 0; z-index: 10; pointer-events: none; }
.pills { padding: var(--s-3) calc(var(--s-5) + var(--safe-right)) 0 calc(var(--s-5) + var(--safe-left)); }
</style>
