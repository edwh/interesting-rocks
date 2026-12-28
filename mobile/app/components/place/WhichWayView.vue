<script setup lang="ts">
// Which way? (ux.md S-10): the distance and the way to one place from the GPS alone, with no map and no connection.
// It draws a ready-made `WayView` (lib/place/way.ts); WhichWay.vue, the layer, owns the position and the heading.
import { computed } from 'vue'
import { t } from '@rocks/core/text'
import type { WayView } from '~/lib/place/way'
import FullLayer from '~/components/ui/FullLayer.vue'
import BearingArrow from './BearingArrow.vue'

const props = defineProps<{
  name: string
  view: WayView
  /** The heading the arrow turns against, null for north-up. */
  heading: number | null
  /** The line for screen readers, already throttled; empty until there is something to say. */
  announcement: string
  /** The person has marked this place visited. */
  visited: boolean
  /** Log a visit is offered on arrival (milestone 4). */
  canLog?: boolean
  /** No Mark as visited on arrival: a place the person added that is not on the map for everyone (new-places.md 3.4). */
  noMarks?: boolean
  /** The words of the way back into the visit flow, as on the card. */
  moreText?: string
}>()
const emit = defineEmits<{ back: []; 'show-on-map': []; directions: []; visit: []; log: [] }>()

const NOTE_TEXT = computed(() => ({
  'way.rough': t('way.rough', { n: props.view.accuracyM ?? 0 }),
  'way.northup': t('way.northup'),
  'way.calibrate': t('way.calibrate'),
}))
const statusText = computed(() => {
  switch (props.view.statusKey) {
    case 'way.off':
      return t('way.off')
    case 'way.approx':
      return t('way.approx')
    case 'way.denied':
      return t('way.denied')
    case 'way.waiting':
      return t('way.waiting')
    case 'way.slow':
      return t('way.slow')
    case 'way.here':
      return t('way.here')
    default:
      return ''
  }
})
const hintText = computed(() => {
  if (props.view.hintKey === 'way.here_approx') return t('way.here_approx')
  if (props.view.hintKey === 'way.here_hint') return t('way.here_hint')
  return ''
})
</script>

<template>
  <FullLayer :title="t('way.title')" testid="way" @close="emit('back')">
    <p class="to" data-testid="way-to">{{ t('way.to', { name }) }}</p>

    <BearingArrow v-if="view.state === 'fix' && view.bearingDeg !== null" :bearing="view.bearingDeg" :heading="heading" />

    <div v-if="view.state === 'fix' && view.distanceM !== null" class="reading" data-testid="way-reading">
      <p class="distance" data-testid="way-distance">{{ view.distanceText }}</p>
      <p class="direction" data-testid="way-direction">{{ view.directionWord }}</p>
    </div>

    <p v-if="statusText" class="status" :class="{ here: view.arrived }" data-testid="way-status">{{ statusText }}</p>
    <p v-if="hintText" class="hint" data-testid="way-hint">{{ hintText }}</p>

    <p v-if="view.state === 'fix' && view.accuracyM !== null" class="gps" data-testid="way-gps">{{ t('way.status', { n: view.accuracyM }) }}</p>
    <p
      v-for="n in view.notes"
      :key="n"
      class="note"
      :class="{ warn: n === 'way.rough' }"
      :data-testid="`way-note-${n.slice(4)}`"
    >
      {{ NOTE_TEXT[n] }}
    </p>

    <p class="sr-only" role="status" aria-live="polite" data-testid="way-live">{{ announcement }}</p>

    <template #footer>
      <div class="buttons">
        <!-- On arrival (decision I-70): "Mark as visited" is the primary button and opens the visit flow; once visited,
             "Add photos or a comment" opens the flow alone. -->
        <button v-if="view.arrived && !visited && !noMarks" type="button" class="btn primary" data-testid="way-visit" @click="emit('visit')">
          {{ t('way.visit') }}
        </button>
        <button v-else-if="view.arrived && visited && canLog" type="button" class="btn primary" data-testid="way-log" @click="emit('log')">
          {{ moreText ?? t('card.visit.more') }}
        </button>
        <button type="button" class="btn" data-testid="way-map" @click="emit('show-on-map')">{{ t('way.map') }}</button>
        <button type="button" class="btn" data-testid="way-directions" @click="emit('directions')">{{ t('way.dir') }}</button>
      </div>
    </template>
  </FullLayer>
</template>

<style scoped>
.to { margin: 0 0 var(--s-6); font-size: var(--fs-body); color: var(--muted); text-align: center; overflow-wrap: anywhere; }
.reading { text-align: center; margin-top: var(--s-6); }
.distance { margin: 0; font-family: var(--serif); font-size: 2.5rem; line-height: 1.1; font-weight: 600; }
.direction { margin: var(--s-2) 0 0; font-size: var(--fs-page-title); }
.status { margin: var(--s-6) 0 var(--s-2); text-align: center; font-size: var(--fs-page-title); font-family: var(--serif); }
.status.here { color: var(--open); }
.hint, .gps, .note { margin: var(--s-2) 0; text-align: center; font-size: var(--fs-small); line-height: var(--lh-small); color: var(--muted); }
.note.warn { color: var(--limited-text); }
.buttons { display: flex; flex-wrap: wrap; gap: var(--s-3); }
.btn {
  flex: 1 1 8rem; min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
.btn.primary { order: -1; flex-basis: 100%; border-color: var(--sand); background: var(--sand); color: var(--on-sand); font-weight: 600; }
.sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
</style>
