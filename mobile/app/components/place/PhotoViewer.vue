<script setup lang="ts">
// The photo viewer layer (ux.md S-09). First version: a close button, so the layer host can mount it.
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useUiStore } from '~/stores/ui'

defineProps<{ placeId: string; index?: number }>()
const ui = useUiStore()
</script>

<template>
  <section :data-testid="`layer-${LAYER.VIEWER}`" role="dialog" aria-modal="true" :aria-label="t('viewer.close')">
    <button type="button" data-testid="sheet-close" @click="ui.closeLayer(LAYER.VIEWER)">{{ t('viewer.close') }}</button>
  </section>
</template>
