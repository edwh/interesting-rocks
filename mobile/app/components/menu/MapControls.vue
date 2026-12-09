<script setup lang="ts">
// The controls that sit on the map (ux.md S-03): zoom at the right edge, and the bottom row Filters, List and Locate.
// All are in the lower half and at least 48 px (D-UX-13). The Filters button carries the badge (what is switched
// on), the List button the number in view, and Locate has its own state and name (S-04). The page decides what
// each does; these only raise events.
import { computed } from 'vue'
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import Spinner from '~/components/ui/Spinner.vue'
import { locateName } from '~/lib/list/locate'
import type { LocateState } from '~/lib/list/locate'

const props = defineProps<{
  filtersCount: number
  /** Places in view, or null while not known. */
  listCount: number | null
  locate: LocateState
  /** "GPS ±12 m" over the Locate button while following, else empty. */
  chip: string
}>()
const emit = defineEmits<{
  'zoom-in': []
  'zoom-out': []
  'open-filters': []
  'open-list': []
  locate: []
}>()

const filtersLabel = computed(() => (props.filtersCount > 0 ? t('map.filters_n', { n: props.filtersCount }) : t('map.filters')))
const listLabel = computed(() => (props.listCount === null ? t('map.list') : t('map.list_n', { n: fmtNumber(props.listCount) })))
</script>

<template>
  <div class="controls" data-testid="map-controls">
    <div class="zoom">
      <button type="button" class="btn" data-testid="map-zoom-in" :aria-label="t('map.zoom_in')" @click="emit('zoom-in')"><Icon name="plus" /></button>
      <button type="button" class="btn" data-testid="map-zoom-out" :aria-label="t('map.zoom_out')" @click="emit('zoom-out')"><Icon name="minus" /></button>
    </div>
    <p v-if="chip" class="chip" data-testid="map-accuracy" role="status">{{ chip }}</p>
    <div class="row">
      <button type="button" class="btn wide" data-testid="map-filters" :aria-label="filtersLabel" @click="emit('open-filters')">
        <Icon name="filter" /><span class="word">{{ t('map.filters') }}</span><span v-if="filtersCount > 0" class="badge" aria-hidden="true">{{ filtersCount }}</span>
      </button>
      <button type="button" class="btn wide" data-testid="map-list" :aria-label="listLabel" @click="emit('open-list')">
        <Icon name="list" /><span class="word">{{ t('map.list') }}</span><span v-if="listCount !== null" class="badge" aria-hidden="true">{{ fmtNumber(listCount) }}</span>
      </button>
      <button
        type="button" class="btn locate" :class="`locate-${locate}`" data-testid="map-locate" :aria-label="locateName(locate)" @click="emit('locate')"
      >
        <Spinner v-if="locate === 'waiting'" :size="24" />
        <Icon v-else name="locate" />
        <span v-if="locate === 'denied' || locate === 'off'" class="slash" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.controls { position: absolute; inset: 0; pointer-events: none; z-index: 10; }
.zoom { position: absolute; right: calc(var(--s-5) + var(--safe-right)); bottom: calc(var(--target) + var(--s-8) + var(--safe-bottom) + var(--s-9)); display: flex; flex-direction: column; gap: var(--s-3); pointer-events: auto; }
.chip {
  position: absolute; right: calc(var(--s-5) + var(--safe-right)); bottom: calc(var(--row) + var(--s-8) + var(--safe-bottom)); margin: 0;
  padding: var(--s-2) var(--s-5); background: var(--panel); color: var(--ink); border: 1px solid var(--edge); border-radius: var(--r-pill);
  font-family: var(--mono); font-size: var(--fs-mono); pointer-events: auto;
}
.row {
  /* Beside an open side panel on a wide window (--cover-left, ux.md 1.5; 0 on a phone). */
  position: absolute; left: calc(var(--s-5) + var(--safe-left) + var(--cover-left, 0px)); right: calc(var(--s-5) + var(--safe-right)); bottom: calc(var(--s-5) + var(--safe-bottom));
  display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); pointer-events: auto;
}
.btn {
  position: relative; min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center; gap: var(--s-3);
  padding: 0 var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); box-shadow: var(--shadow-float); font: inherit;
}
.wide { padding: 0 var(--s-6); }
/* A wide window (ux.md 1.5): Filters and List side by side at the left, Locate at the right, rather than List alone in
   the middle of a long row. */
.is-wide .row { justify-content: flex-start; }
.is-wide .locate { margin-left: auto; }
.badge { font-family: var(--mono); font-size: var(--fs-mono); background: var(--sand); color: var(--on-sand); border-radius: var(--r-pill); padding: 0 var(--s-3); min-width: 1.5em; text-align: center; }
.locate { min-width: var(--row); min-height: var(--row); border-radius: var(--r-pill); }
.locate-following { color: var(--sand); border-color: var(--sand); }
.slash { position: absolute; width: 60%; height: 2px; background: currentColor; transform: rotate(-45deg); }
</style>
