<script setup lang="ts">
// The Layers and filters layer (ux.md S-05). First version: the heading and the Done button, so the layer host
// can mount it.
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useUiStore } from '~/stores/ui'

const ui = useUiStore()
</script>

<template>
  <section :data-testid="`layer-${LAYER.FILTERS}`" role="dialog" aria-modal="true" aria-labelledby="filters-title">
    <h2 id="filters-title" tabindex="-1">{{ t('filters.title') }}</h2>
    <button type="button" data-testid="filters-done" @click="ui.closeLayer(LAYER.FILTERS)">{{ t('filters.done') }}</button>
  </section>
</template>
