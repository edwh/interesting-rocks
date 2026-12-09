<script setup lang="ts">
// The 16 px mini pin of lists, chips and toggles (ux.md S-03 table): the layer's colour, its glyph, a white rim. The
// colour and glyph ink are the layer's own data, so they come in as props and are drawn inline. Decorative.
import { computed } from 'vue'
import { glyphSvg } from '@rocks/core/icons'

const props = withDefaults(defineProps<{ icon: string; colour: string; ink: string; size?: number }>(), { size: 16 })
const glyph = computed(() => glyphSvg(props.icon, { ink: props.ink || undefined, cut: props.colour || undefined, size: Math.round(props.size * 0.7) }))
</script>

<template>
  <!-- The glyph markup is our own artwork from core, never user text. -->
  <!-- eslint-disable-next-line vue/no-v-html -->
  <span class="mini-pin" aria-hidden="true" :style="{ width: `${size}px`, height: `${size}px`, background: colour }" v-html="glyph" />
</template>

<style scoped>
.mini-pin {
  display: inline-flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box;
  border: 1.5px solid var(--pin-rim); border-radius: var(--r-pill);
}
</style>
