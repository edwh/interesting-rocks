<script setup lang="ts">
// The disclosure (ux.md S-16, D-UX-32): its own full-height screen shown before any system permission prompt for alerts,
// in the normal flow. It names the data (location), how it is used and, for exploring, the words "even when the app is
// closed or the screen is off". It has Continue and Not now only; where the phone's
// location question follows on an iPhone, Continue alone (Apple's guideline 5.1.1(iv), decision I-100). The while-open variant says only that the location is
// used while the app is open: it leaves out the background words and the notice.
import { ref, useId } from 'vue'
import { t } from '@rocks/core/text'
import { useModalFocus } from '~/composables/useModalFocus'
import { useNoAdvert } from '~/components/ads/useNoAdvert'

withDefaults(defineProps<{ variant: 'exploring' | 'whileOpen'; continueOnly?: boolean }>(), { continueOnly: false })
const emit = defineEmits<{ continue: []; cancel: [] }>()

const root = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const titleId = `disclosure-title-${useId()}`
// This screen is drawn inside the page (a route), which is the map root the layers make inert; so it does not inert it.
// The part of the page behind it is made inert by AlertsView instead.
useModalFocus(root, heading, { inertMap: false })
// A permission explanation shows no advertisement (ux.md S-25, I-21).
useNoAdvert()
</script>

<template>
  <section ref="root" class="disclosure" role="dialog" aria-modal="true" :aria-labelledby="titleId" data-testid="alerts-disclosure" :data-variant="variant">
    <div class="disclosure-body">
      <h2 :id="titleId" ref="heading" class="disclosure-title" tabindex="-1">{{ variant === 'exploring' ? t('alerts.disclosure.title') : t('alerts.disclosure_open.title') }}</h2>
      <p class="disclosure-text" data-testid="alerts-disclosure-body">{{ variant === 'exploring' ? t('alerts.disclosure.body') : t('alerts.disclosure_open.body') }}</p>
      <p v-if="variant === 'exploring'" class="disclosure-text" data-testid="alerts-disclosure-body2">{{ t('alerts.disclosure.body2') }}</p>
    </div>
    <div class="disclosure-actions">
      <button type="button" class="disclosure-continue" data-testid="alerts-disclosure-continue" @click="emit('continue')">{{ t('alerts.disclosure.continue') }}</button>
      <button v-if="!continueOnly" type="button" class="disclosure-cancel" data-testid="alerts-disclosure-cancel" @click="emit('cancel')">{{ t('alerts.disclosure.cancel') }}</button>
    </div>
  </section>
</template>

<style scoped>
.disclosure {
  position: fixed; inset: 0; z-index: 45; display: flex; flex-direction: column; justify-content: space-between;
  background: var(--panel); color: var(--ink);
  padding: calc(var(--safe-top) + var(--s-6)) calc(var(--page-pad) + var(--safe-right)) calc(var(--s-5) + var(--safe-bottom)) calc(var(--page-pad) + var(--safe-left));
}
/* A wide window (ux.md 1.5): the words and the buttons are a column of readable width (--col-card, app.css) in the middle. */
.is-wide .disclosure {
  padding-left: max(calc(var(--page-pad) + var(--safe-left)), calc((100% - var(--col-card)) / 2));
  padding-right: max(calc(var(--page-pad) + var(--safe-right)), calc((100% - var(--col-card)) / 2));
  justify-content: center; gap: var(--s-8);
}
.disclosure-body { overflow: auto; }
.disclosure-title { margin: 0 0 var(--s-5); font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); outline: none; }
.disclosure-text { margin: 0 0 var(--s-4); font-size: var(--fs-body); line-height: var(--lh-body); }
.disclosure-actions { display: grid; gap: var(--s-3); flex: none; }
.disclosure-continue {
  min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--open); color: var(--on-open); font: inherit; font-weight: 600;
}
.disclosure-cancel { min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: transparent; color: var(--ink); font: inherit; }
</style>
