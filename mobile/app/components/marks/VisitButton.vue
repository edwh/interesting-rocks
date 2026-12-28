<script setup lang="ts">
// "Mark as visited" and its done state (ux.md S-08): one tap marks today and opens the visit flow (decision I-70). Once
// visited, a line says so with the date, and there are two buttons: "Edit my visit" (S-12b), where the date, the photos, the
// comment and the report are changed and the visit is removed, and Share. Its parts are laid out by the row they stand in,
// with the card's others. It emits and never writes: the card's container calls the marks store and opens the layers.
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'

defineProps<{
  /** The day visited, `YYYY-MM-DD`, or null. */
  visitedOn: string | null
  /** The words of the done line, "Visited 5 Dec 2026". */
  visitedText: string | null
  /** Share is offered: the place is on the map, so the website has a page for it. */
  canShare?: boolean
}>()
const emit = defineEmits<{ mark: []; edit: []; share: [] }>()
</script>

<template>
  <div class="visit" data-testid="card-visit">
    <button v-if="!visitedOn" type="button" class="btn mark" data-testid="card-visit-mark" @click="emit('mark')">
      {{ t('card.visit.mark') }}
    </button>
    <template v-else>
      <p class="done" data-testid="card-visit-done"><Icon name="check" :size="20" /><span>{{ visitedText }}</span></p>
      <button type="button" class="btn" data-testid="card-visit-edit" @click="emit('edit')">{{ t('card.visit.edit') }}</button>
      <button v-if="canShare" type="button" class="btn" data-testid="card-visit-share" @click="emit('share')">
        <Icon name="share" :size="20" /><span>{{ t('card.visit.share') }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped>
/* The buttons take their places in the row around them (PlaceCard's .actions). */
.visit { display: contents; }
.btn {
  flex: 1 1 auto; min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
  font: inherit; display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: 0 var(--s-5);
}
.mark { border-color: var(--sand); background: var(--sand); color: var(--on-sand); font-weight: 600; }
.done { flex: 1 1 100%; display: flex; align-items: center; gap: var(--s-2); margin: 0; color: var(--visited); font-weight: 600; }
</style>
