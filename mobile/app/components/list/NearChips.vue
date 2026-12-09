<script setup lang="ts">
// In Places near mode the layer switches sit on a strip of chips with their counts instead of on headings
// (ux.md S-07, WEB-053). Each chip is a switch: drawn 36 px tall with a 48 px target.
import { fmtNumber } from '@rocks/core/format'
import type { ChipView } from '~/lib/list/model'
import MiniPin from './MiniPin.vue'

defineProps<{ chips: readonly ChipView[] }>()
const emit = defineEmits<{ toggle: [key: string, on: boolean] }>()
</script>

<template>
  <div class="chips" data-testid="near-chips" role="group">
    <button
      v-for="c in chips" :key="c.layer" type="button" role="switch" class="chip" :class="{ off: !c.on }" :aria-checked="c.on"
      :aria-label="c.switchLabel" :data-testid="`layer-switch-${c.layerKey}`" @click="emit('toggle', c.layerKey, !c.on)"
    >
      <MiniPin :icon="c.icon" :colour="c.colour" :ink="c.ink" :size="13" />
      <span class="chip-name">{{ c.name }}</span>
      <span class="chip-count">{{ fmtNumber(c.count) }}</span>
    </button>
  </div>
</template>

<style scoped>
.chips { display: flex; flex-wrap: wrap; gap: var(--s-2); padding: var(--s-2) var(--page-pad); }
.chip {
  display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--target); padding: 0 var(--s-5);
  border: 1px solid var(--edge); border-radius: var(--r-pill); background: var(--panel); color: var(--ink); font: inherit; font-size: var(--fs-small);
}
.chip.off { color: var(--muted); text-decoration: line-through; border-style: dashed; }
.chip-count { font-family: var(--mono); font-size: var(--fs-mono); color: var(--muted); }
</style>
