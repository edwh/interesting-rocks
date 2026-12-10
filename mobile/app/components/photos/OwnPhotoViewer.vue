<script setup lang="ts">
// One of the person's own photos in the photo viewer (photos.md section 7: "a tap opens it in the viewer with its state and
// Remove"; ux.md S-08): the phone's own copy (or the small copy kept, or the author's from the server), its state word, the line
// that explains it, and "Remove this photo", which asks first. No credit line and no Report: it is the person's own. When the
// photo is removed, or is not the signed-in person's, or photos are switched off, there is nothing to show and the layer closes.
import { computed, watch } from 'vue'
import { t } from '@rocks/core/text'
import type { CardPhoto } from '~/lib/place/card-model'
import { useMyPhotos } from '~/lib/photos/useMyPhotos'
import PhotoViewerView from '~/components/place/PhotoViewerView.vue'

const props = defineProps<{ id: string }>()
const emit = defineEmits<{ close: [] }>()

const { items, loaded, remove } = useMyPhotos(() => ({ clientId: props.id }))
const item = computed(() => items.value[0] ?? null)
const photos = computed<CardPhoto[]>(() => (item.value === null ? [] : [{ url: item.value.src, alt: '', credit: { text: '', parts: [] } }]))

watch(
  [loaded, item],
  ([isLoaded, it]) => {
    if (isLoaded && it === null) emit('close')
  },
  { immediate: true },
)
</script>

<template>
  <PhotoViewerView v-if="item" :photos="photos" @close="emit('close')">
    <template #foot>
      <div class="own" data-testid="viewer-own" :data-shown="item.shown">
        <p class="state" data-testid="viewer-own-state">{{ item.word }}</p>
        <p v-if="item.explain" class="explain" data-testid="viewer-own-explain">{{ item.explain }}</p>
        <button type="button" class="remove" data-testid="viewer-own-remove" @click="remove(item.id)">{{ t('log.photo.remove') }}</button>
      </div>
    </template>
  </PhotoViewerView>
</template>

<style scoped>
.own { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); text-align: center; color: var(--on-visited-badge); }
.own p { margin: 0; }
.state { font-weight: 600; }
.explain { font-size: var(--fs-small); line-height: var(--lh-small); max-width: 34rem; }
.remove {
  min-height: var(--target); padding: 0 var(--s-5); border: 0; background: transparent; color: var(--on-visited-badge);
  text-decoration: underline; font: inherit;
}
</style>
