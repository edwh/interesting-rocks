<script setup lang="ts">
// The photo viewer of a place (ux.md S-09, container; PhotoViewer.vue is the layer): reads the place's photos and shows them in `PhotoViewerView`: the data's own,
// then people's accepted photos while photos are on and the phone is online (photos.md section 7, the same list as the card's,
// from the answer kept in memory), each of those with "Report this photo", which opens the report (LAYER.FLAG).
// A place with no photos has nothing to show, so the layer closes itself (the card never opens it offline).
import { computed, watch } from 'vue'
import { LAYER } from '@rocks/core/nav'
import type { CardPhoto } from '~/lib/place/card-model'
import { useCardData } from '~/lib/place/useCardData'
import { usePeoplePhotos } from '~/lib/photos/usePeoplePhotos'
import { useUiStore } from '~/stores/ui'
import PhotoViewerView from './PhotoViewerView.vue'

const props = withDefaults(defineProps<{ placeId?: string; layerKey?: string; index?: number }>(), { index: 0 })
const emit = defineEmits<{ close: [] }>()

const id = computed(() => props.placeId ?? props.layerKey ?? '')
const data = useCardData(() => id.value)
const people = usePeoplePhotos({ placeId: () => id.value, placeName: () => data.model.value?.name ?? '', online: () => data.online.value })
const photos = computed(() => [...(data.model.value?.photos ?? []), ...people.photos.value])
const ui = useUiStore()

watch(
  () => [data.state.value, photos.value.length] as const,
  ([state, n]) => {
    if (state !== 'loading' && n === 0) emit('close')
  },
  { immediate: true },
)

function report(p: CardPhoto): void {
  if (!p.people) return
  ui.openLayer(LAYER.FLAG, { key: p.people.key, props: { photoKey: p.people.key, author: p.people.author } })
}
</script>

<template>
  <!-- drawn once the place is read, so the tapped photo's place in the list counts the data's own photos before people's -->
  <PhotoViewerView v-if="photos.length && data.state.value !== 'loading'" :photos="photos" :index="props.index" @close="emit('close')" @report="report" />
</template>
