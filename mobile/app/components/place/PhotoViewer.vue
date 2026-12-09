<script setup lang="ts">
// The photo viewer layer (ux.md S-09, container): reads the place's photos and shows them in `PhotoViewerView`.
// A place with no photos has nothing to show, so the layer closes itself (the card never opens it offline).
import { computed, watch } from 'vue'
import { useCardData } from '~/lib/place/useCardData'
import PhotoViewerView from './PhotoViewerView.vue'

const props = withDefaults(defineProps<{ placeId?: string; layerKey?: string; index?: number }>(), { index: 0 })
const emit = defineEmits<{ close: [] }>()

const id = computed(() => props.placeId ?? props.layerKey ?? '')
const data = useCardData(() => id.value)
const photos = computed(() => data.model.value?.photos ?? [])

watch(
  () => [data.state.value, photos.value.length] as const,
  ([state, n]) => {
    if (state !== 'loading' && n === 0) emit('close')
  },
  { immediate: true },
)
</script>

<template>
  <PhotoViewerView v-if="photos.length" :photos="photos" :index="props.index" @close="emit('close')" />
</template>
