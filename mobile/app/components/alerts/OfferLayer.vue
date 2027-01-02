<script setup lang="ts">
// The first-start offer of nearby alerts (decision I-27, ux.md S-01): one full-height screen after the Welcome sheet, in
// the words of the explanation that comes before any permission (S-16 `alerts.disclosure.*`), with "Turn it on" as the
// main button and "Not now". "Turn it on" agrees to the explanation and runs the whole set-up for exploring (I-28); the
// phone's own questions follow it by themselves. "Not now", Back, or leaving the screen unanswered is remembered.
// Opened again from the card at Locate (`again`), its main button says Continue. Where the phone's location question
// follows on an iPhone, Continue is the only button: Apple does not allow a way out between a message and its question
// (guideline 5.1.1(iv), decision I-100); the question itself is where the person says no.
import { onBeforeUnmount, ref, useId } from 'vue'
import { t } from '@rocks/core/text'
import { useModalFocus } from '~/composables/useModalFocus'
import { useNoAdvert } from '~/components/ads/useNoAdvert'
import { useAlertsStore } from '~/stores/alerts'

withDefaults(defineProps<{ again?: boolean }>(), { again: false })
defineEmits<{ close: [] }>()

const store = useAlertsStore()
const root = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const titleId = `offer-title-${useId()}`
useModalFocus(root, heading)
// A permission explanation shows no advertisement (ux.md S-25, I-21).
useNoAdvert()

let answered = false
function turnOn(): void {
  answered = true
  void store.offerActions.turnOn()
}
function notNow(): void {
  answered = true
  store.offerActions.notNow()
}
onBeforeUnmount(() => {
  if (!answered) store.offerActions.notNow()
})
</script>

<template>
  <section ref="root" class="offer" role="dialog" aria-modal="true" :aria-labelledby="titleId" data-testid="layer-offer">
    <div class="offer-body">
      <template v-if="store.offerMode === 'whileOpen'">
        <!-- an iPhone (decision I-22): the while-open mode's explanation, and that alerts with the app closed come later -->
        <h2 :id="titleId" ref="heading" class="offer-title" tabindex="-1">{{ t('alerts.disclosure_open.title') }}</h2>
        <p class="offer-text" data-testid="offer-body">{{ t('alerts.disclosure_open.body') }}</p>
        <p class="offer-text" data-testid="offer-ios-later">{{ t('alerts.offer.ios_later') }}</p>
      </template>
      <template v-else>
        <h2 :id="titleId" ref="heading" class="offer-title" tabindex="-1">{{ t('alerts.disclosure.title') }}</h2>
        <p class="offer-text" data-testid="offer-body">{{ t('alerts.disclosure.body') }}</p>
        <p class="offer-text">{{ t('alerts.disclosure.body2') }}</p>
      </template>
      <p class="offer-text offer-later">{{ t('alerts.offer.later') }}</p>
    </div>
    <div class="offer-actions">
      <button type="button" class="offer-on" data-testid="offer-turn-on" @click="turnOn">{{ again || store.asksPlainly ? t('alerts.disclosure.continue') : t('alerts.offer.turn_on') }}</button>
      <button v-if="!store.asksPlainly" type="button" class="offer-not-now" data-testid="offer-not-now" @click="notNow">{{ t('alerts.disclosure.cancel') }}</button>
    </div>
  </section>
</template>

<style scoped>
.offer {
  position: fixed; inset: 0; z-index: 45; display: flex; flex-direction: column; justify-content: space-between;
  background: var(--panel); color: var(--ink);
  padding: calc(var(--safe-top) + var(--s-6)) calc(var(--page-pad) + var(--safe-right)) calc(var(--s-5) + var(--safe-bottom)) calc(var(--page-pad) + var(--safe-left));
}
/* A wide window (ux.md 1.5): the words and the buttons are a column of readable width (--col-card, app.css) in the middle. */
.is-wide .offer {
  padding-left: max(calc(var(--page-pad) + var(--safe-left)), calc((100% - var(--col-card)) / 2));
  padding-right: max(calc(var(--page-pad) + var(--safe-right)), calc((100% - var(--col-card)) / 2));
  justify-content: center; gap: var(--s-8);
}
.offer-body { overflow: auto; }
.offer-title { margin: 0 0 var(--s-5); font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); outline: none; }
.offer-text { margin: 0 0 var(--s-4); font-size: var(--fs-body); line-height: var(--lh-body); }
.offer-later { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.offer-actions { display: grid; gap: var(--s-3); flex: none; }
.offer-on {
  min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--open); color: var(--on-open); font: inherit; font-weight: 600;
}
.offer-not-now { min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: transparent; color: var(--ink); font: inherit; }
</style>
