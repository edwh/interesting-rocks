<script setup lang="ts">
// The place card (ux.md S-08), in the website's order: photo block and credit, eyebrow, place, the distance chip,
// about and note, the "hidden by filters" line, [seam: recent visits], [seam: comments], facts, the "Data:" line or the
// Milestone Society's credit, the actions,
// [seam: your reports]. The name is the heading of the sheet around it (PlaceCardSheet), which sits above this.
// It takes everything as props and raises events; the container (PlaceCardSheet) owns the stores and the services.
import { t } from '@rocks/core/text'
import type { CardModel, DistanceChip } from '~/lib/place/card-model'
import Icon from '~/components/ui/Icon.vue'
import VisitButton from '~/components/marks/VisitButton.vue'
import WantButton from '~/components/marks/WantButton.vue'
import FactsTable from './FactsTable.vue'
import PhotoCarousel from './PhotoCarousel.vue'
import SocietyCredit from './SocietyCredit.vue'

withDefaults(
  defineProps<{
    model: CardModel
    /** How far and which way, or null with no position fix. */
    chip: DistanceChip | null
    /** Today's local day, the latest a visit can be dated. */
    today: string
    photoIndex?: number
    /**
     * Marks need an account (I-25): signed out, a line says so above the buttons, which then lead to sign-in; in a copy
     * with no server address the line says marking is not switched on.
     */
    marksNote?: 'signin' | 'noserver' | null
    /**
     * A place added through the app (its id starts ir-, new-places.md 5.4): card.added_app; 'mine' when this person added it,
     * card.added_by_you as well. null for every other place.
     */
    added?: 'app' | 'mine' | null
    /** "Hide holy wells": the words of the Hide button while the place's layer is on, else null (no button). */
    hideLabel?: string | null
  }>(),
  { photoIndex: 0, marksNote: null, added: null, hideLabel: null },
)
const emit = defineEmits<{
  /** The distance chip: straight to Which way? (S-10). */
  'open-way': [id: string]
  'open-photos': [index: number]
  /** `date` is empty to remove the visit. */
  visit: [id: string, date: string]
  /** "Mark as visited": marks today, then the visit flow opens (decision I-70). */
  mark: [id: string]
  /** "Add photos or info" on a place already visited: the visit flow without a new mark. */
  'visit-more': [id: string]
  want: [id: string, on: boolean]
  /** Directions: the container asks Which way? or the maps app (lib/place/directions.ts). */
  directions: [id: string]
  more: [id: string]
  /** Hide: the container switches the place's layer off. */
  hide: [id: string]
  'copy-coordinates': [text: string]
  photo: [index: number]
}>()
</script>

<template>
  <article class="card" :data-testid="`card-${model.id}`">
    <PhotoCarousel
      v-if="!model.removed && model.photos.length"
      :photos="model.photos"
      :index="photoIndex"
      @open-viewer="emit('open-photos', $event)"
      @index="emit('photo', $event)"
    />

    <p class="eyebrow" data-testid="card-eyebrow">
      <span class="dot" :style="{ background: model.eyebrow.color }" aria-hidden="true" />
      <span>{{ model.eyebrow.text }}</span>
    </p>
    <p v-if="model.placeLine" class="place" data-testid="card-place">{{ model.placeLine }}</p>
    <p v-if="added" class="place" data-testid="card-added-app">{{ t('card.added_app') }}</p>
    <p v-if="added === 'mine'" class="place" data-testid="card-added-by-you">{{ t('card.added_by_you') }}</p>

    <button
      v-if="chip && !model.removed"
      type="button"
      class="chip"
      data-testid="card-chip"
      :aria-label="chip.sr"
      @click="emit('open-way', model.id)"
    >
      <span>{{ chip.label }}</span>
      <Icon name="back" :size="18" class="chev" />
    </button>

    <p v-if="model.removed" class="removed" data-testid="card-removed">{{ t('card.removed') }}</p>
    <p v-if="model.about" class="about" data-testid="card-about">{{ model.about }}</p>
    <p v-if="model.note" class="note" data-testid="card-note">{{ model.note }}</p>
    <p v-if="model.hidden" class="hidden-line" data-testid="card-hidden">{{ t('card.hidden') }}</p>

    <!-- SEAM (milestone 4): "Recent visits", the community status of this place, goes here, from the status record
         that the server returns. Nothing is built for it in milestone 1; the slot is the whole contract. -->
    <slot name="community" />
    <!-- Comments (comments.md 2.1): after Recent visits, drawn by the container only while the server has comments on. -->
    <slot name="comments" />

    <FactsTable :facts="model.facts" @copy-coordinates="emit('copy-coordinates', $event)" />
    <p v-if="model.dataLine" class="data" data-testid="card-data">{{ model.dataLine }}</p>
    <SocietyCredit v-if="model.society" :record="model.society.record" :revised="model.society.revised" />

    <p v-if="marksNote === 'signin'" class="signin-note" data-testid="card-signin-note">{{ t('card.signin_note') }}</p>
    <p v-else-if="marksNote === 'noserver'" class="signin-note" data-testid="card-noserver-note">{{ t('card.noserver_note') }}</p>
    <div class="actions" data-testid="card-actions">
      <VisitButton
        :visited-on="model.visited?.on ?? null"
        :visited-text="model.visited?.text ?? null"
        :today="today"
        @mark="emit('mark', model.id)"
        @unmark="emit('visit', model.id, '')"
        @change-date="emit('visit', model.id, $event)"
        @more="emit('visit-more', model.id)"
      />
      <WantButton :on="model.wanted" @toggle="emit('want', model.id, $event)" />
      <template v-if="!model.removed">
        <button type="button" class="act" data-testid="card-directions" aria-haspopup="dialog" @click="emit('directions', model.id)">{{ t('card.dir') }}</button>
        <button v-if="model.moreUrl" type="button" class="act" data-testid="card-more" @click="emit('more', model.id)">{{ model.moreLabel }}</button>
        <button v-if="hideLabel" type="button" class="act" data-testid="card-hide" @click="emit('hide', model.id)">{{ hideLabel }}</button>
      </template>
    </div>
    <!-- "Couldn't find it, or spotted a problem?": the whole report form (decision I-70). -->
    <slot name="log" />

    <!-- SEAM (milestone 4): "Your reports on this place" goes here. -->
    <slot name="mine" />
  </article>
</template>

<style scoped>
.card { display: block; color: var(--ink); max-width: 100%; }
.eyebrow {
  display: flex; align-items: center; gap: var(--s-2); margin: var(--s-4) 0 var(--s-1); text-transform: uppercase;
  letter-spacing: var(--ls-label); font-size: var(--fs-label); line-height: var(--lh-label); color: var(--muted);
}
.dot { width: 10px; height: 10px; border-radius: var(--r-pill); flex: none; }
.place { margin: 0 0 var(--s-3); color: var(--muted); font-size: var(--fs-small); }
.chip {
  display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--target); margin: 0 0 var(--s-3); padding: 0 var(--s-5);
  border: 1px solid var(--edge); border-radius: var(--r-pill); background: var(--panel); color: var(--ink); font: inherit;
}
.chev { transform: scaleX(-1); }
.about { max-width: 62ch; margin: var(--s-3) 0; font-size: var(--fs-body); line-height: var(--lh-body); }
.note { max-width: 62ch; margin: var(--s-3) 0; font-size: var(--fs-small); line-height: var(--lh-small); color: var(--muted); }
.removed, .hidden-line { margin: var(--s-3) 0; font-size: var(--fs-small); color: var(--limited-text); }
.signin-note { max-width: 62ch; margin: 0 0 var(--s-3); font-size: var(--fs-small); line-height: var(--lh-small); color: var(--muted); }
.data { margin: 0 0 var(--s-5); font-size: var(--fs-caption); line-height: var(--lh-caption); color: var(--muted); }
.actions { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-3); margin-bottom: var(--s-6); }
.actions > :first-child { grid-column: 1 / -1; }
/* A last button alone on its row (Hide, when there is no More info) takes the whole row. */
.actions > :last-child:nth-child(even) { grid-column: 1 / -1; }
.act {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
</style>
