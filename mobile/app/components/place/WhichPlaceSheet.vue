<script setup lang="ts">
// The "Which place?" chooser sheet (ux.md S-03). First version: the ids it was given, as buttons that open the card.
import { LAYER } from '@rocks/core/nav'
import { useUiStore } from '~/stores/ui'

const props = defineProps<{ placeIds: string[] }>()
const ui = useUiStore()

function open(id: string): void {
  ui.openLayer(LAYER.CARD, { key: id, props: { placeId: id } })
}
</script>

<template>
  <section :data-testid="`layer-${LAYER.CHOOSER}`" role="dialog" aria-modal="true">
    <ul>
      <li v-for="id in props.placeIds" :key="id">
        <button type="button" @click="open(id)">{{ id }}</button>
      </li>
    </ul>
  </section>
</template>
