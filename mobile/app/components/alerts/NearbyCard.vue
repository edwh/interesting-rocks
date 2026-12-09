<script setup lang="ts">
// The in-app nearby card (ux.md S-17): the visible side of an alert while the app is on screen. The same model and the
// same words as the notification. One place shows its title, its text and, online, its first photo with the credit line
// (never a photo without it); several places show "N places near you" and up to five lines. One place has the three
// buttons of the notification, several only Not now. Tapping the card opens the place, or the places. It stays until
// acted on or swiped away. A view: the host does what the buttons mean.
import { computed, ref, watch } from 'vue'
import { photoUrl } from '@rocks/core/places'
import { t } from '@rocks/core/text'
import type { AlertModel } from '@rocks/core/ports'

// `canMark` (decision I-25): "Mark visited" is shown only while the person may mark places, that is signed in.
const props = withDefaults(defineProps<{ model: AlertModel; photoBase: string; online: boolean; canMark?: boolean }>(), { canMark: false })
const emit = defineEmits<{ open: []; visited: []; directions: []; 'not-now': []; dismiss: [] }>()

const single = computed(() => props.model.kind === 'single')
/** The photo could not be loaded: the words stand alone, without the loading line or a credit for a picture nobody sees. */
const failed = ref(false)
/** A picture is drawn only when there is one, the phone is online and the credit that goes with it exists. */
const photo = computed(() => {
  const m = props.model
  if (!props.online || failed.value || m.photo === null || m.credit === null) return null
  return { src: photoUrl(props.photoBase, m.photo.src), credit: m.credit }
})
/** The first line of the expanded text is the collapsed one, shown as the line under the title. */
const detail = computed(() => (props.model.bigText ?? props.model.text).split('\n').filter((l) => l !== ''))
const loaded = ref(false)
watch(
  () => props.model,
  () => {
    loaded.value = false
    failed.value = false
  },
)
const name = computed(() => (single.value ? props.model.title : t('notify.many.title', { n: props.model.total })))

let startX: number | null = null
function down(e: PointerEvent): void {
  startX = e.clientX
}
function up(e: PointerEvent): void {
  if (startX === null) return
  const dx = e.clientX - startX
  startX = null
  if (Math.abs(dx) >= 64) emit('dismiss')
}
</script>

<template>
  <section class="nearby" :data-kind="model.kind" data-testid="nearby-card" @pointerdown="down" @pointerup="up">
    <button type="button" class="nearby-open" :aria-label="t('nearby.open_label', { name })" data-testid="nearby-open" @click="emit('open')">
      <h2 class="nearby-title" data-testid="nearby-title">{{ model.title }}</h2>
      <template v-if="single">
        <p v-for="(l, i) in detail" :key="i" class="nearby-line" :data-testid="i === 0 ? 'nearby-text' : undefined">{{ l }}</p>
      </template>
      <template v-else>
        <p class="nearby-line nearby-names" data-testid="nearby-text">{{ model.text }}</p>
        <ul class="nearby-lines" data-testid="nearby-lines">
          <li v-for="(l, i) in model.lines" :key="i">{{ l }}</li>
          <li v-if="model.more" data-testid="nearby-more">{{ model.more }}</li>
        </ul>
      </template>
    </button>
    <figure v-if="photo" class="nearby-figure" data-testid="nearby-photo-figure">
      <img class="nearby-photo" :src="photo.src" alt="" data-testid="nearby-photo" @load="loaded = true" @error="failed = true" />
      <p v-if="!loaded" class="nearby-loading" data-testid="nearby-photo-loading">{{ t('nearby.photo_loading') }}</p>
      <figcaption class="nearby-credit" data-testid="nearby-credit">{{ photo.credit }}</figcaption>
    </figure>
    <div class="nearby-actions">
      <template v-if="single">
        <button v-if="canMark" type="button" class="nearby-btn" data-testid="nearby-visited" @click="emit('visited')">{{ t('notify.act.visited') }}</button>
        <button type="button" class="nearby-btn" data-testid="nearby-directions" @click="emit('directions')">{{ t('notify.act.directions') }}</button>
      </template>
      <button type="button" class="nearby-btn" data-testid="nearby-not-now" @click="emit('not-now')">{{ t('notify.act.not_now') }}</button>
      <button type="button" class="nearby-btn nearby-dismiss" data-testid="nearby-dismiss" :aria-label="t('nearby.dismiss')" @click="emit('dismiss')">{{ t('nearby.dismiss') }}</button>
    </div>
  </section>
</template>

<style scoped>
.nearby {
  margin: 0 calc(var(--s-3) + var(--safe-right)) 0 calc(var(--s-3) + var(--safe-left)); padding: var(--s-3);
  border: 1px solid var(--edge); border-radius: var(--r-card, var(--r-ctl)); background: var(--panel); color: var(--ink);
  box-shadow: var(--shadow-float); animation: nearby-in 0.2s ease-out; touch-action: pan-y;
}
@media (prefers-reduced-motion: reduce) { .nearby { animation: none; } }
@keyframes nearby-in { from { transform: translateY(-12px); opacity: 0; } to { transform: none; opacity: 1; } }
.nearby-open { display: block; width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; }
.nearby-title { margin: 0 0 var(--s-1); font-family: var(--serif); font-size: var(--fs-progress); line-height: var(--lh-progress); }
.nearby-line { margin: 0 0 var(--s-1); font-size: var(--fs-body); line-height: var(--lh-body); }
.nearby-lines { margin: var(--s-2) 0 0; padding-left: var(--s-5); font-size: var(--fs-small); line-height: var(--lh-small); }
.nearby-figure { margin: var(--s-3) 0 0; }
.nearby-photo { display: block; width: 100%; max-height: 160px; object-fit: cover; border-radius: var(--r-ctl); }
.nearby-loading { margin: var(--s-1) 0 0; color: var(--muted); font-size: var(--fs-small); }
.nearby-credit { margin-top: var(--s-1); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.nearby-actions { display: flex; flex-wrap: wrap; gap: var(--s-2); margin-top: var(--s-3); }
.nearby-btn { flex: 1 1 auto; min-height: var(--target); padding: 0 var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: transparent; color: var(--ink); font: inherit; }
.nearby-dismiss { flex: 0 0 auto; color: var(--muted); border-color: transparent; }
</style>
