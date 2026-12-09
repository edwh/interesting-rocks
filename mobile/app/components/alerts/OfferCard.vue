<script setup lang="ts">
// The offer of nearby alerts once more, as a small card, the first time the person uses Locate after "Not now" on the
// first-start offer (decision I-27, ux.md S-01). It is shown once; the menu row stays the way in after that.
// On an iPhone it offers the while-open mode, in its own words (decision I-22).
import { t } from '@rocks/core/text'

withDefaults(defineProps<{ whileOpen?: boolean }>(), { whileOpen: false })
const emit = defineEmits<{ on: []; no: [] }>()
</script>

<template>
  <section class="offer-card" data-testid="offer-card" :aria-label="t('alerts.disclosure.title')">
    <h2 class="offer-card-title">{{ t('alerts.disclosure.title') }}</h2>
    <p class="offer-card-text" data-testid="offer-card-body">{{ t(whileOpen ? 'alerts.offer.card_body_open' : 'alerts.offer.card_body') }}</p>
    <div class="offer-card-actions">
      <button type="button" class="offer-card-on" data-testid="offer-card-on" @click="emit('on')">{{ t('alerts.offer.turn_on') }}</button>
      <button type="button" class="offer-card-no" data-testid="offer-card-no" @click="emit('no')">{{ t('alerts.offer.card_no') }}</button>
    </div>
  </section>
</template>

<style scoped>
.offer-card {
  margin: 0 var(--page-pad); padding: var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-card, var(--r-ctl));
  background: var(--panel); color: var(--ink); box-shadow: var(--shadow-float);
}
.offer-card-title { margin: 0 0 var(--s-2); font-family: var(--serif); font-size: var(--fs-progress); line-height: var(--lh-progress); }
.offer-card-text { margin: 0 0 var(--s-3); font-size: var(--fs-body); line-height: var(--lh-body); }
.offer-card-actions { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-3); }
.offer-card-on {
  min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--open); color: var(--on-open); font: inherit; font-weight: 600;
}
.offer-card-no { min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: transparent; color: var(--ink); font: inherit; }
</style>
