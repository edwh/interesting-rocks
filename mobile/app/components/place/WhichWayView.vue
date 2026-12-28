<script setup lang="ts">
// Which way? (ux.md S-10): the distance and the way to one place from the GPS alone, working with no connection. The
// arrow, the distance and the notes fill the upper half; the lower half is the map, given in the `map` slot (WhichWay.vue
// makes it, and leaves the slot empty when it cannot). It draws a ready-made `WayView` (lib/place/way.ts); WhichWay.vue,
// the layer, owns the position and the heading.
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
const emit = defineEmits<{ back: []; directions: []; visit: []; log: [] }>()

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
  <FullLayer :title="t('way.title')" testid="way" fill @close="emit('back')">
    <div class="way" :class="{ 'with-map': !!$slots.map }">
      <div class="way-top" data-testid="way-top">
        <p class="to" data-testid="way-to">{{ t('way.to', { name }) }}</p>
        <div v-if="view.state === 'fix' && view.bearingDeg !== null" class="pointer">
          <BearingArrow class="compass" :bearing="view.bearingDeg" :heading="heading" />
          <div v-if="view.distanceM !== null" class="reading" data-testid="way-reading">
            <p class="distance" data-testid="way-distance">{{ view.distanceText }}</p>
            <p class="direction" data-testid="way-direction">{{ view.directionWord }}</p>
            <p v-if="view.accuracyM !== null" class="gps" data-testid="way-gps">{{ t('way.status', { n: view.accuracyM }) }}</p>
          </div>
        </div>
        <p v-if="statusText" class="status" :class="{ here: view.arrived }" data-testid="way-status">{{ statusText }}</p>
        <p v-if="hintText" class="hint" data-testid="way-hint">{{ hintText }}</p>
        <p
          v-for="n in view.notes"
          :key="n"
          class="note"
          :class="{ warn: n === 'way.rough' }"
          :data-testid="`way-note-${n.slice(4)}`"
        >
          {{ NOTE_TEXT[n] }}
        </p>
      </div>
      <slot name="map" />
    </div>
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
        <button type="button" class="btn" data-testid="way-directions" @click="emit('directions')">{{ t('way.dir') }}</button>
      </div>
    </template>
  </FullLayer>
</template>

<style scoped>
/* The upper half: the arrow beside the distance, then the notes. It scrolls on its own when large text needs more room;
   the map below keeps at least 11rem or 40 percent of the height. */
.way { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.way-top { flex: 0 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: var(--s-3) var(--page-pad); }
.way:not(.with-map) .way-top { flex: 1 1 auto; }
.way > :deep(.way-map) { flex: 1 0 max(11rem, 40%); border-top: 1px solid var(--rule); }
.to { margin: 0 0 var(--s-3); font-size: var(--fs-body); color: var(--muted); text-align: center; overflow-wrap: anywhere; }
.pointer { display: flex; align-items: center; justify-content: center; gap: var(--s-5); }
.compass { flex: none; }
.compass:deep(.rose), .pointer :deep(.rose) { width: min(34vw, 9rem); margin: 0; }
.way:not(.with-map) .pointer :deep(.rose) { width: min(50vw, 14rem); }
.reading { min-width: 0; }
.distance { margin: 0; font-family: var(--serif); font-size: 2.25rem; line-height: 1.1; font-weight: 600; }
.direction { margin: var(--s-1) 0 0; font-size: var(--fs-page-title); }
.status { margin: var(--s-3) 0 var(--s-1); text-align: center; font-size: var(--fs-page-title); font-family: var(--serif); }
.status.here { color: var(--open); }
.hint, .note { margin: var(--s-2) 0 0; text-align: center; font-size: var(--fs-small); line-height: var(--lh-small); color: var(--muted); }
.gps { margin: var(--s-1) 0 0; font-size: var(--fs-small); line-height: var(--lh-small); color: var(--muted); }
.note.warn { color: var(--limited-text); }
.buttons { display: flex; flex-wrap: wrap; gap: var(--s-3); }
.btn {
  flex: 1 1 8rem; min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
.btn.primary { order: -1; border-color: var(--sand); background: var(--sand); color: var(--on-sand); font-weight: 600; }
.sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
</style>

<style>
/* On a wide window the words keep to the readable column (ux.md 1.5); the map keeps the whole width. FullLayer sets the class. */
.full-column .way-top { padding-inline: max(var(--page-pad), calc((100% - var(--col-w)) / 2)); }
</style>
