<script setup lang="ts">
// The layers in folded groups, with All on, All off and Find a layer (ux.md S-05). All on and All off are disabled
// when they would change nothing. While the find box has text, matching groups are drawn open whatever their saved
// state, and other layers and groups are hidden; the saved open state is not changed (WEB-014).
import { computed, ref } from 'vue'
import { findLayers, groupLayers } from '@rocks/core/filters'
import type { GroupCode } from '@rocks/core/filters'
import { t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import LayerRow from './LayerRow.vue'
import type { LayerItem } from './LayerRow.vue'

const props = defineProps<{
  layers: readonly LayerItem[]
  /** Groups the person folded. A group not listed is open. */
  openGroups: Readonly<Record<string, boolean>>
}>()
const emit = defineEmits<{ 'toggle-layer': [key: string, on: boolean]; all: [on: boolean]; fold: [group: GroupCode, open: boolean] }>()

const query = ref('')
const groupLabel = (code: GroupCode): string => t(`filters.group.${code}` as TextKey)
const found = computed(() => findLayers(props.layers, query.value, groupLabel))
const onCount = computed(() => props.layers.filter((l) => l.on).length)
const total = computed(() => props.layers.length)
const isOpen = (code: GroupCode): boolean => found.value.active || props.openGroups[code] !== false
/** "N of M on" counts the whole group, not only the layers the find box leaves. */
const wholeGroups = computed(() => new Map(groupLayers(props.layers).map((g) => [g.code, g.layers])))
const sum = (code: GroupCode): { on: number; total: number } => {
  const all = wholeGroups.value.get(code) ?? []
  return { on: all.filter((l) => l.on).length, total: all.length }
}
</script>

<template>
  <section class="layers" data-testid="layer-groups" aria-labelledby="layers-head">
    <div class="layers-head">
      <h3 id="layers-head" class="group-head">{{ t('filters.layers') }} <span class="sum">{{ t('filters.layers_sum', { on: onCount, total }) }}</span></h3>
      <button type="button" class="chip" data-testid="filters-all-on" :disabled="onCount === total" @click="emit('all', true)">{{ t('filters.all_on') }}</button>
      <button type="button" class="chip" data-testid="filters-all-off" :disabled="onCount === 0" @click="emit('all', false)">{{ t('filters.all_off') }}</button>
    </div>
    <input
      v-model="query" type="search" class="find" data-testid="filters-find" :placeholder="t('filters.find')"
      :aria-label="t('filters.find_label')" autocomplete="off" enterkeyhint="search"
    />
    <p v-if="found.active && found.groups.length === 0" class="none" role="status" data-testid="filters-find-none">{{ t('filters.find_none') }}</p>
    <div v-for="g in found.groups" :key="g.code" class="group" :data-testid="`filters-group-${g.code}`">
      <button
        type="button" class="group-row" :aria-expanded="isOpen(g.code)" :aria-controls="`group-body-${g.code}`"
        @click="emit('fold', g.code, !isOpen(g.code))"
      >
        <Icon :name="isOpen(g.code) ? 'chevron-down' : 'chevron-right'" :size="20" />
        <span class="group-name">{{ groupLabel(g.code) }}</span>
        <span class="group-sum">{{ t('filters.group_sum', sum(g.code)) }}</span>
      </button>
      <div v-show="isOpen(g.code)" :id="`group-body-${g.code}`">
        <LayerRow v-for="l in g.layers" :key="l.key" :layer="l" @toggle="(k, on) => emit('toggle-layer', k, on)" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.layers { margin-bottom: var(--s-6); }
.layers-head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-3); margin-bottom: var(--s-3); }
.group-head { flex: 1; margin: 0; font-size: var(--fs-label); letter-spacing: var(--ls-label); text-transform: uppercase; color: var(--muted); font-weight: 400; }
.sum { text-transform: none; letter-spacing: 0; }
.chip {
  min-height: var(--target); padding: 0 var(--s-6); border: 1px solid var(--edge); border-radius: var(--r-pill);
  background: var(--panel); color: var(--ink); font: inherit;
}
.chip:disabled { color: var(--muted); border-color: var(--rule); }
.find {
  width: 100%; box-sizing: border-box; min-height: var(--target); padding: 0 var(--s-5); margin-bottom: var(--s-3);
  border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit; font-size: var(--fs-input);
}
.none { color: var(--muted); }
.group-row {
  display: flex; align-items: center; gap: var(--s-3); width: 100%; min-height: var(--row); padding: 0;
  border: 0; border-bottom: 1px solid var(--rule); background: transparent; color: var(--ink); font: inherit; text-align: left;
}
.group-name { flex: 1; font-weight: 500; font-family: var(--serif); }
.group-sum { color: var(--muted); font-size: var(--fs-small); }
</style>
