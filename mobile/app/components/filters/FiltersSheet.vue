<script setup lang="ts">
// The Layers and filters layer (ux.md S-05): what the map and the list show. A container: it reads the filters store
// and the browse seam and turns the parts' events into store calls. The footer's count comes from the places
// database a moment after the last change and Done closes the sheet. Switches here are reversible in place and
// show no Undo (D-UX-23).
import { computed, ref } from 'vue'
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import BottomSheet from '~/components/ui/BottomSheet.vue'
import type { SheetSnap } from '~/components/ui/BottomSheet.vue'
import { useBrowseStore } from '~/lib/list/browse'
import { layerItems, useShownCount } from '~/lib/list/filterview'
import { useFiltersStore } from '~/stores/filters'
import AccessChecks from './AccessChecks.vue'
import FilterToggles from './FilterToggles.vue'
import type { ToggleKey } from './FilterToggles.vue'
import LayerGroups from './LayerGroups.vue'

defineProps<{ layerKey?: string }>()
const emit = defineEmits<{ close: []; reset: [] }>()

const browse = useBrowseStore()
const filters = useFiltersStore()
const { count } = useShownCount()

const snap = ref<SheetSnap>('half')
const layers = computed(() => layerItems(browse.source?.layers() ?? [], filters.filters, browse.source?.visitedByLayer() ?? new Map()))
const wantedCount = computed(() => browse.source?.wanted().size ?? 0)
const visitedCount = computed(() => browse.source?.visited().size ?? 0)
const result = computed(() => (count.value === null ? t('filters.result_busy') : count.value === 1 ? t('filters.result_one') : t('filters.result_other', { n: fmtNumber(count.value) })))

function change(c: { key: ToggleKey; value: boolean }): void {
  if (c.key === 'highlightsOnly') filters.setHighlights(c.value)
  else if (c.key === 'hideVisited') filters.setHideVisited(c.value)
  else if (c.key === 'visitedOnly') filters.setVisitedOnly(c.value)
  else filters.setWantedOnly(c.value)
}
function reset(): void {
  filters.reset()
  emit('reset')
}
</script>

<template>
  <BottomSheet :title="t('filters.title')" :snap="snap" testid="filters" @close="emit('close')" @snap="(s) => (snap = s)">
    <FilterToggles
      :highlights-only="filters.filters.highlightsOnly" :hide-visited="filters.filters.hideVisited"
      :visited-only="filters.filters.visitedOnly" :wanted-only="filters.filters.wantedOnly" :wanted-count="wantedCount" :visited-count="visitedCount" @change="change"
    />
    <AccessChecks :shown="filters.filters.accessShown" @change="(c) => filters.setAccess(c.access, c.shown)" />
    <button type="button" class="reset" data-testid="filters-reset" @click="reset">{{ t('filters.reset') }}</button>
    <LayerGroups
      :layers="layers" :open-groups="filters.groupOpen"
      @toggle-layer="(k, on) => filters.setLayer(k, on)"
      @all="(on) => filters.setAllLayers(browse.source?.layers() ?? [], on)"
      @fold="(g, open) => filters.foldGroup(g, open)"
    />
    <template #footer>
      <div class="foot">
        <p class="result" data-testid="filters-result" role="status" aria-live="polite">{{ result }}</p>
        <button type="button" class="done" data-testid="filters-done" @click="emit('close')">{{ t('filters.done') }}</button>
      </div>
    </template>
  </BottomSheet>
</template>

<style scoped>
.reset {
  min-height: var(--target); margin: 0 0 var(--s-6); padding: 0 var(--s-6); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
.foot { display: flex; align-items: center; gap: var(--s-5); }
.result { flex: 1; margin: 0; font-family: var(--mono); font-size: var(--fs-mono); }
.done {
  min-height: var(--target); padding: 0 var(--s-8); border: 0; border-radius: var(--r-ctl); background: var(--sand); color: var(--on-sand); font: inherit; font-weight: 500;
}
</style>
