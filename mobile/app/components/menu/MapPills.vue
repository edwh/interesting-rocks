<script setup lang="ts">
// What stands under the search bar (ux.md S-03 states): the one button that starts and stops exploring, the Offline chip, the text search chip, the empty hint and the overview-unavailable chip ("Loading
// places" is MapView's own, at the bottom of the map). Each shows only when it is true. Text is from the text file; they
// sit in a column under the search bar, clear of the controls for walking at the bottom.
import { computed } from 'vue'
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'

const props = defineProps<{
  exploring: boolean
  /** Exploring is off and this phone can: the button starts it. */
  canStart?: boolean
  /** A tap on the button is being carried out: it says so at once, and takes no second tap meanwhile. */
  turning?: 'starting' | 'stopping' | null
  offline: boolean
  searchText: string
  empty: boolean
  /** The view's centre is outside the places' area (the near Continent, the open sea): the empty note says where they are. */
  far?: boolean
  overviewOff: boolean
}>()
const emit = defineEmits<{ 'start-exploring': []; 'stop-exploring': []; 'open-offline-info': []; 'clear-search': []; 'dismiss-overview': []; 'show-places': [] }>()

const label = computed(() => {
  if (props.turning === 'starting') return t('alerts.status.starting')
  if (props.turning === 'stopping') return t('alerts.status.stopping')
  return props.exploring ? t('alerts.stop') : t('alerts.start')
})
</script>

<template>
  <div class="pills" data-testid="map-pills">
    <button v-if="exploring" type="button" class="go stop" data-testid="map-stop-exploring" :disabled="!!turning" @click="emit('stop-exploring')">
      <Icon name="stop" /><span>{{ label }}</span>
    </button>
    <button v-else-if="canStart" type="button" class="go start" data-testid="map-start-exploring" :disabled="!!turning" @click="emit('start-exploring')">
      <Icon name="compass" /><span>{{ label }}</span>
    </button>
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
  </div>
</template>

<style scoped>
.pills { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-3); pointer-events: none; }
.pill {
  display: inline-flex; align-items: center; gap: var(--s-3); min-height: 2rem; margin: 0; padding: 0 var(--s-5); max-width: 100%; box-sizing: border-box;
  background: var(--panel); color: var(--ink); border: 1px solid var(--edge); border-radius: var(--r-pill); font-size: var(--fs-small); pointer-events: auto;
}
/* The one filled button on the map, green to start and red to stop, as large and in the same place both ways. */
.go {
  display: inline-flex; align-items: center; gap: var(--s-3); min-height: 3.25rem; margin: 0; padding: 0 var(--s-8) 0 var(--s-6); max-width: 100%;
  border: 0; border-radius: var(--r-pill); box-shadow: var(--shadow-float); font: inherit; font-weight: 600; pointer-events: auto; cursor: pointer;
}
.start { background: var(--open); color: var(--on-open); }
.stop { background: var(--sand); color: var(--on-sand); }
.go:disabled { opacity: 1; background: var(--panel); color: var(--ink); box-shadow: inset 0 0 0 1px var(--edge); }
.pill-btn, .pill-btn-whole { font: inherit; color: inherit; }
.pill-btn { min-width: var(--target); min-height: var(--target); border: 0; background: transparent; padding: 0 var(--s-3); display: inline-flex; align-items: center; justify-content: center; }
.pill-btn-whole { min-height: var(--target); cursor: pointer; }
.clip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hint { align-self: center; }
.show { font-weight: 600; text-decoration: underline; flex: none; }
</style>
