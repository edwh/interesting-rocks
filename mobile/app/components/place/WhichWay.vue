<script setup lang="ts">
// The Which way? layer (ux.md S-10). First version: the title and a back button, so the layer host can mount it.
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useUiStore } from '~/stores/ui'

defineProps<{ placeId: string }>()
const ui = useUiStore()
</script>

<template>
  <section :data-testid="`layer-${LAYER.WAY}`" role="dialog" aria-modal="true" :aria-label="t('way.title')">
    <button type="button" data-testid="sheet-close" @click="ui.closeLayer(LAYER.WAY)">{{ t('way.back') }}</button>
    <h2 tabindex="-1">{{ t('way.title') }}</h2>
  </section>
</template>
