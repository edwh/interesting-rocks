<script setup lang="ts">
// A layer glyph or an interface icon by name. Always decorative: the control around it has the name.
import { computed } from 'vue'
import { glyphNames, glyphSvg } from '@rocks/core/icons'
import { UI_ICONS } from './uiIcons'

const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 24 })

const glyphs = new Set(glyphNames())
const isGlyph = computed(() => !(props.name in UI_ICONS) && glyphs.has(props.name))
/** Layer glyphs are our own artwork from core (never user text), so the markup is safe to insert. */
const glyphMarkup = computed(() => (isGlyph.value ? glyphSvg(props.name, { size: props.size }) : ''))
const path = computed(() => UI_ICONS[props.name] ?? UI_ICONS.info ?? '')
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -->
  <span v-if="isGlyph" class="icon" aria-hidden="true" :data-icon="name" v-html="glyphMarkup" />
  <svg
    v-else
    class="icon"
    :data-icon="name"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path :d="path" />
  </svg>
</template>

<style scoped>
.icon { display: inline-block; flex: none; vertical-align: middle; }
</style>
