<script setup lang="ts">
// "Mark as visited" and its done state (ux.md S-08): one tap marks today and opens the visit flow (decision I-70); the done button shows the date and a tap
// removes the visit; "Change date" opens the phone's own date picker, never later than today (REQ-09, BUG-019).
// It emits and never writes: the card's container makes the snackbar and calls the marks store.
import { ref } from 'vue'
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
}>()
const emit = defineEmits<{ mark: []; unmark: []; 'change-date': [date: string]; more: [] }>()

const picker = ref<HTMLInputElement | null>(null)

function openPicker(): void {
  const el = picker.value
  if (!el) return
  try {
    if (typeof el.showPicker === 'function') {
      el.showPicker()
      return
    }
  } catch {
    // showPicker refuses outside a tap or inside a frame; the click below is the older way.
  }
  el.focus()
  el.click()
}

function picked(): void {
  const v = picker.value?.value ?? ''
  if (v !== '' && v !== props.visitedOn && isValidVisitDay(v, props.today)) emit('change-date', v)
}
</script>

<template>
  <div class="visit" data-testid="card-visit">
    <button v-if="!visitedOn" type="button" class="mark" data-testid="card-visit-mark" @click="emit('mark')">
      {{ t('card.visit.mark') }}
    </button>
    <template v-else>
      <button type="button" class="done" data-testid="card-visit-done" aria-pressed="true" @click="emit('unmark')">
        <Icon name="check" :size="20" />
        <span>{{ visitedText }}</span>
      </button>
      <button type="button" class="change" data-testid="card-visit-change" @click="openPicker">{{ t('card.visit.change') }}</button>
      <button type="button" class="change more" data-testid="card-visit-more" @click="emit('more')">{{ t('card.visit.more') }}</button>
      <input
        ref="picker"
        type="date"
        class="picker"
        data-testid="card-visit-date"
        tabindex="-1"
        :value="visitedOn"
        :max="today"
        :aria-label="t('card.visit.date_label')"
        @change="picked"
      />
    </template>
  </div>
</template>

<style scoped>
.visit { display: flex; flex-wrap: wrap; gap: var(--s-3); align-items: stretch; position: relative; }
.mark, .done, .change {
  min-height: var(--target); border-radius: var(--r-ctl); font: inherit; display: inline-flex; align-items: center;
  justify-content: center; gap: var(--s-3); padding: 0 var(--s-6);
}
.mark { flex: 1 1 100%; border: 1px solid var(--sand); background: var(--sand); color: var(--on-sand); font-weight: 600; }
.done { flex: 1 1 auto; border: 1px solid var(--visited); background: var(--panel); color: var(--visited); font-weight: 600; }
.change { border: 1px solid var(--edge); background: var(--panel); color: var(--ink); }
.more { flex: 1 1 100%; }
.picker { position: absolute; inset: auto 0 0 auto; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
</style>
