<script setup lang="ts">
// "Within 10 miles of PR3 2NX" with its slider, Nearer and Further buttons and a clear button (ux.md S-06). The slider
// raises `step` as it moves and `commit` when it is released, so the map refits once, not on every step. The two
// buttons do the same job for a person who cannot drag.
import { computed } from 'vue'
import { NEAR_STEPS } from '@rocks/core/filters'
import { fmtNearStep } from '@rocks/core/format'
import type { Units } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'

const props = defineProps<{
  /** Where from: the searched name, or "your location". */
  name: string
  /** My location is chosen but there is no fix yet. */
  waiting: boolean
  stepIndex: number
  units: Units
}>()
const emit = defineEmits<{ step: [index: number]; commit: [index: number]; clear: [] }>()

const last = NEAR_STEPS.length - 1
const label = computed(() => (props.waiting ? t('near.waiting') : t('near.within', { distance: fmtNearStep(props.stepIndex, props.units), name: props.name })))
const valueText = computed(() => fmtNearStep(props.stepIndex, props.units))

function read(e: Event): number {
  return Number((e.target as HTMLInputElement).value)
}
function nudge(by: number): void {
  const next = Math.min(last, Math.max(0, props.stepIndex + by))
  emit('step', next)
  emit('commit', next)
}
</script>

<template>
  <section class="card" data-testid="distance-card" aria-labelledby="distance-label">
    <div class="card-head">
      <p id="distance-label" class="label" role="status" data-testid="near-label">{{ label }}</p>
      <button type="button" class="clear" data-testid="near-clear" :aria-label="t('near.clear')" @click="emit('clear')">
        <Icon name="close" />
      </button>
    </div>
    <div class="slider-row">
      <button type="button" class="step" data-testid="near-nearer" :aria-label="t('near.nearer')" :disabled="stepIndex <= 0" @click="nudge(-1)">
        <Icon name="minus" />
      </button>
      <input
        type="range" class="slider" data-testid="near-slider" min="0" :max="last" step="1" :value="stepIndex"
        :aria-label="t('near.slider')" :aria-valuetext="valueText"
        @input="emit('step', read($event))" @change="emit('commit', read($event))"
      />
      <button type="button" class="step" data-testid="near-further" :aria-label="t('near.further')" :disabled="stepIndex >= last" @click="nudge(1)">
        <Icon name="plus" />
      </button>
    </div>
    <div class="ends"><span>{{ fmtNearStep(0, units) }}</span><span>{{ fmtNearStep(last, units) }}</span></div>
  </section>
</template>

<style scoped>
.card {
  margin-top: var(--s-3); padding: var(--s-3) var(--s-5); background: var(--panel); color: var(--ink);
  border: 1px solid var(--edge); border-radius: var(--r-panel); box-shadow: var(--shadow-float);
}
.card-head { display: flex; align-items: center; gap: var(--s-3); }
.label { flex: 1; margin: 0; font-weight: 500; }
.clear, .step {
  flex: none; min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center;
  border: 0; background: transparent; color: var(--ink); border-radius: var(--r-ctl);
}
.step:disabled { color: var(--muted); }
.slider-row { display: flex; align-items: center; gap: var(--s-3); }
.slider { flex: 1; min-height: var(--target); accent-color: var(--sand); }
.ends { display: flex; justify-content: space-between; color: var(--muted); font-size: var(--fs-small); padding: 0 var(--target); }
</style>
