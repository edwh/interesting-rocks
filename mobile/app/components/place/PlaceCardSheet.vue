<script setup lang="ts">
// The place card layer (ux.md S-08). First version: the heading and a close button, so the layer host can mount it.
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useUiStore } from '~/stores/ui'

const props = defineProps<{ placeId: string }>()
const ui = useUiStore()
</script>

<template>
  <section :data-testid="`layer-${LAYER.CARD}`" role="dialog" aria-modal="true" :aria-label="props.placeId">
    <h2 tabindex="-1">{{ props.placeId }}</h2>
    <button type="button" data-testid="sheet-close" :aria-label="t('card.close')" @click="ui.closeLayer(LAYER.CARD)">
      {{ t('card.close') }}
    </button>
  </section>
</template>
