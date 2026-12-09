<script setup lang="ts">
// The arrow of Which way? (ux.md S-10): it points the way to the place. With a heading the arrow turns by the
// bearing minus the heading and the "N" turns the other way, so it stays on north; with none the rose is north-up
// and the arrow is drawn at the true bearing. Decorative: the words beside it say the same.
import { computed } from 'vue'
import { arrowAngles } from '~/lib/place/way'

const props = defineProps<{ bearing: number; heading: number | null }>()
const angles = computed(() => arrowAngles(props.bearing, props.heading))
</script>

<template>
  <svg
    class="rose"
    viewBox="-100 -100 200 200"
    aria-hidden="true"
    focusable="false"
    :data-north-up="angles.northUp"
  >
    <circle r="92" class="ring" />
    <g class="north" :style="{ transform: `rotate(${angles.roseDeg}deg)` }" data-testid="bearing-north">
      <text y="-70" text-anchor="middle" class="n">N</text>
    </g>
    <g class="arrow" data-testid="bearing-arrow" :data-rotation="angles.rotationDeg" :style="{ transform: `rotate(${angles.rotationDeg}deg)` }">
      <path d="M0 -62 L30 24 L0 8 L-30 24 Z" />
    </g>
  </svg>
</template>

<style scoped>
.rose { width: min(70vw, 16rem); height: auto; display: block; margin: 0 auto; }
.ring { fill: none; stroke: var(--edge); stroke-width: 2; }
.n { fill: var(--ink); font-family: var(--sans); font-size: 20px; font-weight: 700; }
.arrow path { fill: var(--sand); stroke: var(--ink); stroke-width: 3; stroke-linejoin: round; }
.north, .arrow { transform-origin: 0 0; transform-box: view-box; }
</style>
