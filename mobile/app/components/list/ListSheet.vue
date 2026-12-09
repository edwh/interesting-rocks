<script setup lang="ts">
// The list layer (ux.md S-07). First version: the heading and the close button, so the layer host can mount it.
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useUiStore } from '~/stores/ui'

const ui = useUiStore()
</script>

<template>
  <section :data-testid="`layer-${LAYER.LIST}`" role="dialog" aria-modal="true" aria-labelledby="list-title">
    <h2 id="list-title" tabindex="-1">{{ t('list.title') }}</h2>
    <button type="button" data-testid="sheet-close" :aria-label="t('list.close')" @click="ui.closeLayer(LAYER.LIST)">
      {{ t('list.close') }}
    </button>
  </section>
</template>
