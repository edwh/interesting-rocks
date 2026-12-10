<script setup lang="ts">
// The 16 px mini pin of lists, chips and toggles (ux.md S-03 table): the layer's colour, its glyph, a white rim. The
// colour and glyph ink are the layer's own data, so they come in as props and are drawn inline. Decorative.
// `square`: the mini pin of a place the person added (new-places.md 2.6), a rounded square, never a circle; its glyph may be
// `ask` ("I am not sure"); `faded` draws it as the map does a place not accepted.
import { computed } from 'vue'
import { glyphSvg } from '@rocks/core/icons'
import { ASK_GLYPH, askSvg } from '~/lib/places/look'

const props = withDefaults(defineProps<{ icon: string; colour: string; ink: string; size?: number; square?: boolean; faded?: boolean }>(), {
  size: 16,
  square: false,
  faded: false,
})
const glyph = computed(() => {
  const size = Math.round(props.size * 0.7)
  if (props.icon === ASK_GLYPH) return askSvg(size, props.faded ? props.colour : props.ink || '#ffffff')
  return glyphSvg(props.icon, { ink: (props.faded ? props.colour : props.ink) || undefined, cut: props.faded ? undefined : props.colour || undefined, size })
})
</script>

<template>
  <!-- The glyph markup is our own artwork from core, never user text. -->
  <!-- eslint-disable-next-line vue/no-v-html -->
  <span
    class="mini-pin" :class="{ square, faded }" aria-hidden="true"
    :style="{ width: `${size}px`, height: `${size}px`, background: faded ? 'var(--pin-rim)' : colour, borderColor: faded ? colour : undefined }"
    v-html="glyph"
  />
</template>

<style scoped>
.mini-pin {
  display: inline-flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box;
  border: 1.5px solid var(--pin-rim); border-radius: var(--r-pill);
}
.mini-pin.square { border-radius: 4px; }
.mini-pin.faded { opacity: 0.45; }
</style>
