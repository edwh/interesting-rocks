<template>
  <svg class="logo" :width="size" :height="size" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="var(--sand)" />
    <g transform="translate(4 4) scale(1.333)" style="--c: var(--sand)" color="var(--on-sand)" v-html="inner" />
  </svg>
</template>

<script setup lang="ts">
import { glyphInner } from '~/lib/glyphs'
withDefaults(defineProps<{ size?: number }>(), { size: 30 })
const inner = glyphInner('cairn')
</script>
