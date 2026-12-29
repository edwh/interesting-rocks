<script setup lang="ts">
// The four switches under "Show" (ux.md S-05): Highlights only, Hide visited, Visited only, Want to visit only. Each is a switch
// with its hint under it. What is changed goes out as `change`; the store decides what is remembered.
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import SwitchPill from './SwitchPill.vue'

export type ToggleKey = 'highlightsOnly' | 'hideVisited' | 'visitedOnly' | 'wantedOnly'

// With nothing marked, the hints of Hide visited, Visited only and Want to visit only says there is nothing yet (I-25).
withDefaults(defineProps<{ highlightsOnly: boolean; hideVisited: boolean; visitedOnly?: boolean; wantedOnly: boolean; wantedCount: number; visitedCount?: number }>(), { visitedOnly: false, visitedCount: 1 })
const emit = defineEmits<{ change: [change: { key: ToggleKey; value: boolean }] }>()
</script>

<template>
  <fieldset class="toggles" data-testid="filter-toggles">
    <legend class="group-head">{{ t('filters.show') }}</legend>
    <div class="toggle">
      <button
        type="button" role="switch" class="toggle-row" data-testid="filters-highlights" :aria-checked="highlightsOnly"
        aria-describedby="hint-highlights" @click="emit('change', { key: 'highlightsOnly', value: !highlightsOnly })"
      >
        <span class="toggle-label">{{ t('filters.highlights') }}</span><SwitchPill :on="highlightsOnly" />
      </button>
      <p id="hint-highlights" class="hint">{{ t('filters.highlights_hint') }}</p>
    </div>
    <div class="toggle">
      <button
        type="button" role="switch" class="toggle-row" data-testid="filters-hide-visited" :aria-checked="hideVisited"
        aria-describedby="hint-hide-visited" @click="emit('change', { key: 'hideVisited', value: !hideVisited })"
      >
        <span class="toggle-label">{{ t('filters.hide_visited') }}</span><SwitchPill :on="hideVisited" />
      </button>
      <p id="hint-hide-visited" class="hint" data-testid="filters-hide-visited-hint">{{ visitedCount > 0 ? t('filters.hide_visited_hint') : t('filters.hide_visited_none') }}</p>
    </div>
    <div class="toggle">
      <button
        type="button" role="switch" class="toggle-row" data-testid="filters-visited" :aria-checked="visitedOnly"
        aria-describedby="hint-visited" @click="emit('change', { key: 'visitedOnly', value: !visitedOnly })"
      >
        <span class="toggle-label">{{ visitedCount > 1 ? t('filters.visited_n', { n: fmtNumber(visitedCount) }) : t('filters.visited') }}</span>
        <SwitchPill :on="visitedOnly" />
      </button>
      <p id="hint-visited" class="hint" data-testid="filters-visited-hint">{{ visitedCount > 0 ? t('filters.visited_hint') : t('filters.hide_visited_none') }}</p>
    </div>
    <div class="toggle">
      <button
        type="button" role="switch" class="toggle-row" data-testid="filters-wanted" :aria-checked="wantedOnly"
        aria-describedby="hint-wanted" @click="emit('change', { key: 'wantedOnly', value: !wantedOnly })"
      >
        <span class="toggle-label">{{ wantedCount > 0 ? t('filters.wanted_n', { n: fmtNumber(wantedCount) }) : t('filters.wanted') }}</span>
        <SwitchPill :on="wantedOnly" />
      </button>
      <p id="hint-wanted" class="hint" data-testid="filters-wanted-hint">{{ wantedCount > 0 ? t('filters.wanted_hint') : t('filters.wanted_none') }}</p>
    </div>
  </fieldset>
</template>

<style scoped>
.toggles { border: 0; margin: 0 0 var(--s-6); padding: 0; min-width: 0; }
.group-head { padding: 0; font-size: var(--fs-label); letter-spacing: var(--ls-label); text-transform: uppercase; color: var(--muted); margin-bottom: var(--s-2); }
.toggle-row {
  display: flex; align-items: center; justify-content: space-between; gap: var(--s-6); width: 100%; min-height: var(--target);
  padding: 0; border: 0; background: transparent; color: var(--ink); font: inherit; text-align: left;
}
.toggle-label { font-weight: 500; }
.hint { margin: 0 0 var(--s-3); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
