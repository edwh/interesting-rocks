<script setup lang="ts">
// "Mark as visited" and its done state (ux.md S-08): one tap marks today and opens the visit flow (decision I-70). Once
// visited, the date is a button with a small arrow, which opens a row under it with the date, in the phone's own date field,
// never later than today, and "Remove this visit" (REQ-09, BUG-019); beside it Share, and under both the way back into the
// visit flow. Its buttons are laid out by the row they stand in, with the card's others.
// It emits and never writes: the card's container makes the snackbar and calls the marks store.
import { ref, useId, watch } from 'vue'
import { t } from '@rocks/core/text'
import { isValidVisitDay } from '@rocks/core/places'
import Icon from '~/components/ui/Icon.vue'

const props = defineProps<{
  /** The day visited, `YYYY-MM-DD`, or null. */
  visitedOn: string | null
  /** The done button's words, "Visited 5 Dec 2026". */
  visitedText: string | null
  /** Today as the phone sees it; no visit can be later. */
  today: string
  /** The words of the way back into the visit flow: "Add photos or a comment". */
  moreText: string
  /** Share is offered: the place is on the map, so the website has a page for it. */
  canShare?: boolean
}>()
const emit = defineEmits<{ mark: []; unmark: []; 'change-date': [date: string]; more: []; share: [] }>()

const uid = useId()
const editing = ref(false)
watch(
  () => props.visitedOn,
  (on) => {
    if (on === null) editing.value = false
  },
)

function picked(e: Event): void {
  const v = (e.target as HTMLInputElement).value
  if (v !== '' && v !== props.visitedOn && isValidVisitDay(v, props.today)) emit('change-date', v)
}
</script>

<template>
  <div class="visit" data-testid="card-visit">
    <button v-if="!visitedOn" type="button" class="btn mark" data-testid="card-visit-mark" @click="emit('mark')">
      {{ t('card.visit.mark') }}
    </button>
    <template v-else>
      <button
        type="button" class="btn done" data-testid="card-visit-done"
        :aria-label="`${visitedText}. ${t('card.visit.edit')}`" :aria-expanded="editing" :aria-controls="`${uid}-edit`"
        @click="editing = !editing"
      >
        <Icon name="check" :size="20" />
        <span>{{ visitedText }}</span>
        <Icon :name="editing ? 'chevron-up' : 'chevron-down'" :size="16" />
      </button>
      <button v-if="canShare" type="button" class="btn share" data-testid="card-visit-share" @click="emit('share')">
        <Icon name="share" :size="20" /><span>{{ t('card.visit.share') }}</span>
      </button>
      <div v-if="editing" :id="`${uid}-edit`" class="edit" data-testid="card-visit-edit">
        <label class="day">
          <span>{{ t('card.visit.date_label') }}</span>
          <input type="date" data-testid="card-visit-date" :value="visitedOn" :max="today" @change="picked" />
        </label>
        <button type="button" class="btn" data-testid="card-visit-remove" @click="emit('unmark')">{{ t('card.visit.remove') }}</button>
      </div>
      <button type="button" class="btn more" data-testid="card-visit-more" @click="emit('more')">{{ moreText }}</button>
    </template>
  </div>
</template>

<style scoped>
/* The buttons take their places in the row around them (PlaceCard's .actions). */
.visit { display: contents; }
.btn {
  min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit;
  display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: 0 var(--s-5);
}
.mark { flex: 1 1 auto; border-color: var(--sand); background: var(--sand); color: var(--on-sand); font-weight: 600; }
.done { flex: 1 1 auto; border-color: var(--visited); color: var(--visited); font-weight: 600; }
.share { flex: 0 1 auto; }
.more { flex: 1 1 100%; }
.edit {
  flex: 1 1 100%; display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-3); padding: var(--s-3); border: 1px solid var(--rule);
  border-radius: var(--r-ctl);
}
.day { flex: 1 1 10rem; display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-small); color: var(--muted); }
.day input {
  font: inherit; font-size: var(--fs-body); min-height: var(--target); padding: 0 var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink);
}
</style>
