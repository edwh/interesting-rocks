<script setup lang="ts">
// The card of a place the person added, until it is on the map for everyone (MyPlaceCard, ux.md S-08 "Places added through
// the app", new-places.md 2.6): the layer or "Layer not chosen" with the badge, the distance chip, the state line with what
// explains it and what the owner changed, the day it was added and how it was placed, the note under "Your note" with who can
// see it, Which way? and Directions as on any card, Send again for one refused because the rules changed, and Remove. No
// photos, marks, Log a visit, community status or share. The name is the heading of the sheet around it. Drawn from props.
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import type { DistanceChip } from '~/lib/place/card-model'
import type { MyPlaceCardView } from '~/lib/places/card'

defineProps<{ view: MyPlaceCardView; chip: DistanceChip | null; busy?: boolean }>()
const emit = defineEmits<{ way: []; directions: []; remove: []; 'send-again': [] }>()
</script>

<template>
  <article class="card" data-testid="myplace-card" :data-client-id="view.clientId">
    <p class="eyebrow">
      <span class="dot" :style="{ background: view.colour }" aria-hidden="true" />
      <span data-testid="myplace-layer">{{ view.layerName }}</span>
    </p>
    <p class="badge" data-testid="myplace-badge">{{ t('place_mine.badge') }}</p>

    <button v-if="chip" type="button" class="chip" data-testid="card-chip" :aria-label="chip.sr" @click="emit('way')">
      <span>{{ chip.label }}</span>
      <Icon name="back" :size="18" class="chev" />
    </button>

    <p class="state" role="status" data-testid="myplace-state">{{ view.stateText }}</p>
    <p v-if="view.explainText" class="explain" data-testid="myplace-explain">{{ view.explainText }}</p>
    <p v-if="view.changedText" class="explain" data-testid="myplace-changed">{{ view.changedText }}</p>
    <p class="meta" data-testid="myplace-added">{{ view.addedText }}</p>
    <p v-if="view.posText" class="meta" data-testid="myplace-pos">{{ view.posText }}</p>

    <section v-if="view.note" class="note-block">
      <h3 class="head">{{ t('place_mine.note_head') }}</h3>
      <p class="note" data-testid="myplace-note">{{ view.note }}</p>
      <p v-if="view.noteLine" class="meta" data-testid="myplace-note-line">{{ view.noteLine }}</p>
    </section>

    <div class="actions">
      <button v-if="view.action === 'send_again'" type="button" class="act primary" data-testid="myplace-send-again" :disabled="busy" @click="emit('send-again')">
        {{ t('propose.send_again') }}
      </button>
      <button type="button" class="act" data-testid="card-way" @click="emit('way')">{{ t('card.way') }}</button>
      <button type="button" class="act" data-testid="card-directions" @click="emit('directions')">{{ t('card.dir') }}</button>
      <button type="button" class="act remove" data-testid="myplace-remove" :disabled="busy" @click="emit('remove')">{{ t('place_mine.remove') }}</button>
    </div>
  </article>
</template>

<style scoped>
.card { display: block; color: var(--ink); max-width: 100%; }
.eyebrow {
  display: flex; align-items: center; gap: var(--s-2); margin: var(--s-4) 0 var(--s-1); text-transform: uppercase;
  letter-spacing: var(--ls-label); font-size: var(--fs-label); line-height: var(--lh-label); color: var(--muted);
}
.dot { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.badge {
  display: inline-block; margin: 0 0 var(--s-3); padding: 0 var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-pill);
  font-size: var(--fs-small); line-height: 1.8;
}
.chip {
  display: flex; align-items: center; gap: var(--s-2); min-height: var(--target); margin: 0 0 var(--s-3); padding: 0 var(--s-5);
  border: 1px solid var(--edge); border-radius: var(--r-pill); background: var(--panel); color: var(--ink); font: inherit;
}
.chev { transform: scaleX(-1); }
.state { max-width: 62ch; margin: var(--s-3) 0 var(--s-1); font-weight: 600; line-height: var(--lh-body); }
.explain { max-width: 62ch; margin: var(--s-1) 0; font-size: var(--fs-small); color: var(--limited-text); }
.meta { max-width: 62ch; margin: var(--s-1) 0; font-size: var(--fs-small); color: var(--muted); }
.note-block { margin: var(--s-5) 0; }
.head {
  margin: 0 0 var(--s-1); text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label); color: var(--muted);
  font-weight: 600;
}
.note { max-width: 62ch; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: var(--lh-body); }
.actions { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-3); margin: var(--s-5) 0 var(--s-6); }
.act {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
.act.primary { grid-column: 1 / -1; border: 0; background: var(--ink); color: var(--panel); font-weight: 600; }
.act.remove { grid-column: 1 / -1; color: var(--danger); }
.act:disabled { opacity: 0.55; }
</style>
