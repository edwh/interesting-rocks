<template>
  <span class="pin mini" :style="{ '--c': layer.color, '--k': layer.ink }" aria-hidden="true">
    <svg viewBox="0 0 12 12" aria-hidden="true" v-html="glyphInner(layer.icon)" />
  </span>
</template>

<script setup lang="ts">
import { glyphInner } from '~/lib/glyphs'
import type { Layer } from '~/lib/layers'
defineProps<{ layer: Layer }>()
</script>
