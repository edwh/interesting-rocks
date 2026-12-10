<script setup lang="ts">
// The photo viewer layer (ux.md S-09, LAYER.VIEWER): a place's photos (PlacePhotoViewer, opened from the card's photo block),
// or one of the person's own photos (OwnPhotoViewer, opened from "Your photos of this place" or a report in My reports, with
// its state and Remove; photos.md section 7), chosen by `ownId`.
import { computed } from 'vue'
import OwnPhotoViewer from '~/components/photos/OwnPhotoViewer.vue'
import PlacePhotoViewer from './PlacePhotoViewer.vue'

const props = withDefaults(defineProps<{ placeId?: string; layerKey?: string; index?: number; ownId?: string }>(), { index: 0 })
const emit = defineEmits<{ close: [] }>()
const own = computed(() => props.ownId ?? '')
</script>

<template>
  <OwnPhotoViewer v-if="own" :id="own" @close="emit('close')" />
  <PlacePhotoViewer v-else :place-id="placeId" :layer-key="layerKey" :index="index" @close="emit('close')" />
</template>
