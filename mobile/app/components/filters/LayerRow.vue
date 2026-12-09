<script setup lang="ts">
// One layer in the sheet (ux.md S-05): a 56 px row with the mini pin, the name, the description (two lines at most)
// the count in mono and a switch. The whole row toggles it. The count reads "done/total" once some of the layer
// is visited.
import { computed } from 'vue'
import { layerChipCount } from '@rocks/core/filters'
import type { FilterLayer } from '@rocks/core/filters'
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import MiniPin from '~/components/list/MiniPin.vue'
import SwitchPill from './SwitchPill.vue'

export interface LayerItem extends FilterLayer {
  icon: string
  color: string
  ink: string
  /** Places in the layer, and how many of them are visited. */
  total: number
  done: number
  on: boolean
}

const props = defineProps<{ layer: LayerItem }>()
const emit = defineEmits<{ toggle: [key: string, on: boolean] }>()

const chip = computed(() => layerChipCount(props.layer.done, props.layer.total))
</script>

<template>
  <button
    type="button" role="switch" class="layer-row" :aria-checked="layer.on" :data-testid="`layer-switch-${layer.key}`"
    :aria-labelledby="`layer-name-${layer.key}`" :aria-describedby="`layer-desc-${layer.key}`"
    @click="emit('toggle', layer.key, !layer.on)"
  >
    <MiniPin :icon="layer.icon" :colour="layer.color" :ink="layer.ink" />
    <span class="layer-text">
      <span :id="`layer-name-${layer.key}`" class="layer-name">{{ layer.name }}</span>
      <span :id="`layer-desc-${layer.key}`" class="layer-desc">{{ layer.description }}</span>
    </span>
    <span class="layer-count">
      {{ chip.showDone ? t('filters.layer_count_done', { done: fmtNumber(chip.done), total: fmtNumber(chip.total) }) : t('filters.layer_count', { n: fmtNumber(chip.total) }) }}
    </span>
    <SwitchPill :on="layer.on" />
  </button>
</template>

<style scoped>
.layer-row {
  display: flex; align-items: center; gap: var(--s-4); width: 100%; min-height: var(--row); padding: var(--s-2) 0;
  border: 0; border-bottom: 1px solid var(--rule); background: transparent; color: var(--ink); font: inherit; text-align: left;
}
.layer-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.layer-name { font-weight: 500; }
.layer-desc {
  color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small);
  display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.layer-count { font-family: var(--mono); font-size: var(--fs-mono); color: var(--muted); flex: none; }
</style>
