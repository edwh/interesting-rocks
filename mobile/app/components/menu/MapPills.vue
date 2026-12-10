<script setup lang="ts">
// The small status pills on the map (ux.md S-03 states): the Exploring pill with its Stop button, the Offline chip,
// the text search chip, the empty hint, the loading pill and the overview-unavailable chip. Each shows only when it
// is true. Text is from the text file; the pills are the status of the map, not controls for walking, so they sit at
// the top under the bar or above the bottom row.
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'

defineProps<{
  exploring: boolean
  offline: boolean
  searchText: string
  empty: boolean
  /** The view's centre is outside the places' area (the near Continent, the open sea): the empty note says where they are. */
  far?: boolean
  loading: boolean
  overviewOff: boolean
}>()
const emit = defineEmits<{ 'stop-exploring': []; 'open-offline-info': []; 'clear-search': []; 'dismiss-overview': []; 'show-places': [] }>()
</script>

<template>
  <div class="pills" data-testid="map-pills">
    <div v-if="exploring" class="pill" data-testid="map-exploring">
      <span>{{ t('map.exploring') }}</span>
      <button type="button" class="pill-btn" data-testid="map-exploring-stop" @click="emit('stop-exploring')">{{ t('map.exploring_stop') }}</button>
    </div>
    <button v-if="offline" type="button" class="pill pill-btn-whole" data-testid="map-offline" @click="emit('open-offline-info')">{{ t('map.offline') }}</button>
    <div v-if="searchText" class="pill" data-testid="map-search-chip">
      <span class="clip">{{ t('map.search_chip', { text: searchText }) }}</span>
      <button type="button" class="pill-btn" data-testid="map-search-chip-clear" :aria-label="t('map.search_chip_clear')" @click="emit('clear-search')"><Icon name="close" :size="20" /></button>
    </div>
    <button v-if="overviewOff" type="button" class="pill pill-btn-whole" data-testid="map-overview-off" @click="emit('dismiss-overview')">{{ t('map.overview_off') }}</button>
    <div v-if="empty" class="pill hint" data-testid="map-empty-hint">
      <span role="status">{{ far ? t('map.empty_far') : t('map.empty_hint') }}</span>
      <button v-if="far" type="button" class="pill-btn show" data-testid="map-empty-far" @click="emit('show-places')">{{ t('map.empty_far_show') }}</button>
    </div>
    <p v-if="loading" class="pill loading" data-testid="map-loading" role="status">{{ t('map.loading') }}</p>
  </div>
</template>

<style scoped>
.pills { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-3); pointer-events: none; }
.pill {
  display: inline-flex; align-items: center; gap: var(--s-3); min-height: 2rem; margin: 0; padding: 0 var(--s-5); max-width: 100%; box-sizing: border-box;
  background: var(--panel); color: var(--ink); border: 1px solid var(--edge); border-radius: var(--r-pill); font-size: var(--fs-small); pointer-events: auto;
}
.pill-btn, .pill-btn-whole { font: inherit; color: inherit; }
.pill-btn { min-width: var(--target); min-height: var(--target); border: 0; background: transparent; padding: 0 var(--s-3); display: inline-flex; align-items: center; justify-content: center; }
.pill-btn-whole { min-height: var(--target); cursor: pointer; }
.clip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hint, .loading { align-self: center; }
.show { font-weight: 600; text-decoration: underline; flex: none; }
</style>
