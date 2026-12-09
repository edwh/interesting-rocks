<script setup lang="ts">
// Places that buzz (ux.md S-16, ROUTE.ALERTS_LAYERS): the layer groups of the filters sheet (S-05) with their own saved
// set, separate from the layers drawn on the map. A layer is on when its key is in `AlertSettings.layerKeys`. The
// crowded layers start off (listed buildings, plaques, war memorials, milestones, museums), because they would buzz every
// few steps in a town. Every change is written to the plugin at once.
import { computed, ref } from 'vue'
import type { GroupCode } from '@rocks/core/filters'
import { t } from '@rocks/core/text'
import LayerGroups from '~/components/filters/LayerGroups.vue'
import type { LayerItem } from '~/components/filters/LayerRow.vue'
import { layerIsOn, setAllLayers, setLayer } from '~/lib/alerts/settings'
import { useAlertsStore } from '~/stores/alerts'
import { useDataStore } from '~/stores/data'

const store = useAlertsStore()
const data = useDataStore()

const settings = computed(() => store.state.prefs.settings)
const items = computed<LayerItem[]>(() =>
  data.layers.map((l) => ({
    idx: l.idx, key: l.key, name: l.name, description: l.description, family: l.family, defaultOn: l.defaultOn,
    icon: l.icon, color: l.color, ink: l.ink, total: l.placeCount, done: 0, on: layerIsOn(settings.value, l.key),
  })),
)
const listed = computed(() => data.layers.map((l) => l.key))
const open = ref<Record<string, boolean>>({})

function toggle(key: string, on: boolean): void {
  void store.controller.changeSettings({ layerKeys: setLayer(settings.value, key, on).layerKeys })
}
function all(on: boolean): void {
  void store.controller.changeSettings({ layerKeys: setAllLayers(settings.value, listed.value, on).layerKeys })
}
function fold(g: GroupCode, isOpen: boolean): void {
  open.value = { ...open.value, [g]: isOpen }
}
</script>

<template>
  <div class="picker" data-testid="alerts-layer-picker">
    <p class="picker-hint">{{ t('alerts.layers.hint') }}</p>
    <LayerGroups :layers="items" :open-groups="open" @toggle-layer="toggle" @all="all" @fold="fold" />
  </div>
</template>

<style scoped>
.picker-hint { margin: 0 0 var(--s-4); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
