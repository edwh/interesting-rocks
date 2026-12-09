<script setup lang="ts">
// The Menu layer (ux.md S-02). First version: the heading, the close button and the Settings row, so the layer
// host can mount it. The rows with their summaries come next.
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useUiStore } from '~/stores/ui'

const ui = useUiStore()
</script>

<template>
  <section :data-testid="`layer-${LAYER.MENU}`" role="dialog" aria-modal="true" aria-labelledby="menu-title">
    <h2 id="menu-title" tabindex="-1">{{ t('menu.title') }}</h2>
    <button type="button" data-testid="sheet-close" :aria-label="t('common.close')" @click="ui.closeLayer(LAYER.MENU)">
      {{ t('common.close') }}
    </button>
  </section>
</template>
