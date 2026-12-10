<script setup lang="ts">
// The person's own photos (photos.md section 2 step 7, section 7): on the place card as "Your photos of this place", under
// "Your reports on this place", and in a report of My reports. Each with its picture (a grey tile when there is none), its
// status word as a label on the picture, the line that explains it and "Remove this photo". Draws nothing at all while the
// server has photos switched off, or when there are none.
import { useMyPhotos, type OwnPhotoFilter } from '~/lib/photos/useMyPhotos'
import { t } from '@rocks/core/text'
import { LAYER } from '@rocks/core/nav'
import { useUiStore } from '~/stores/ui'

const props = defineProps<{ placeId?: string; reportClientId?: string; heading: string }>()

const { items, remove } = useMyPhotos((): OwnPhotoFilter => {
  if (props.reportClientId) return { reportClientId: props.reportClientId }
  if (props.placeId) return { placeId: props.placeId }
  return null
})

/** A tap on the picture opens it in the viewer, with its state and Remove (photos.md section 7). */
const ui = useUiStore()
function open(id: string): void {
  ui.openLayer(LAYER.VIEWER, { key: `own-${id}`, props: { ownId: id } })
}
</script>

<template>
  <section v-if="items.length" class="own" data-testid="own-photos">
    <h3 class="head">{{ heading }}</h3>
    <ul class="list">
      <li v-for="p in items" :key="p.id" class="item" :data-testid="`own-photo-${p.id}`" :data-shown="p.shown">
        <button
          type="button"
          class="pic"
          :class="{ empty: !p.src, muted: p.shown === 'rejected' || p.shown === 'expired' || p.shown === 'taken_down' }"
          :aria-label="t('card.photo_full')"
          data-testid="own-photo-open"
          @click="open(p.id)"
        >
          <img v-if="p.src" :src="p.src" alt="" />
        </button>
        <div class="words">
          <p class="state" :class="`s-${p.shown}`" data-testid="own-photo-state">{{ p.word }}</p>
          <p v-if="p.explain" class="explain" data-testid="own-photo-explain">{{ p.explain }}</p>
          <button type="button" class="link" data-testid="own-photo-remove" @click="remove(p.id)">{{ t('log.photo.remove') }}</button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.own { margin: 0 0 var(--s-6); }
.head {
  margin: 0 0 var(--s-2); text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label); color: var(--muted); font-weight: 600;
}
.list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-3); }
.item { display: flex; gap: var(--s-3); align-items: flex-start; }
.pic { flex: none; width: 72px; height: 72px; padding: 0; border: 0; border-radius: var(--r-ctl); overflow: hidden; background: var(--rule); }
.pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
.pic.muted img { opacity: 0.55; }
.words { min-width: 0; flex: 1; }
.state { margin: 0; font-weight: 600; }
.state.s-failed, .state.s-rejected, .state.s-taken_down { color: var(--limited-text); }
.explain { margin: var(--s-1) 0 0; color: var(--muted); font-size: var(--fs-small); }
.link { border: 0; background: transparent; color: inherit; text-decoration: underline; min-height: var(--target); padding: 0; font: inherit; }
</style>
