<script setup lang="ts">
// Log a visit (ux.md S-12), the layer LAYER.LOG. This is the first, minimal form (the fixed point other screens build
// against): the title and the choice of what happened. The full form comes in the commits that follow.
import { ref } from 'vue'
import { t } from '@rocks/core/text'
import type { Outcome } from '@rocks/core/api'
import FullLayer from '~/components/ui/FullLayer.vue'

const props = defineProps<{ placeId?: string; layerKey?: string; origin?: 'sheet' | 'notification' }>()
const emit = defineEmits<{ close: [] }>()

const outcome = ref<Outcome | null>(null)
const OUTCOMES: readonly Outcome[] = ['found', 'not_found', 'not_looked']
</script>

<template>
  <FullLayer :title="t('log.title')" testid="log" @close="emit('close')">
    <fieldset class="outcome" data-testid="log-outcome" :data-place="props.placeId ?? props.layerKey">
      <legend>{{ t('log.outcome.head') }}</legend>
      <label v-for="o in OUTCOMES" :key="o" class="row">
        <input v-model="outcome" type="radio" name="outcome" :value="o" :data-testid="`log-outcome-${o}`" />
        <span>{{ t(`log.outcome.${o}`) }}</span>
      </label>
    </fieldset>
  </FullLayer>
</template>

<style scoped>
.outcome { border: 0; margin: 0; padding: 0; }
.outcome legend { text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label); color: var(--muted); margin-bottom: var(--s-3); }
.row { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); }
</style>
