<template>
  <div class="pinband" role="presentation">
    <ul>
      <li v-for="l in LAYERS" :key="l.key">
        <span class="pin" :style="{ '--c': l.color, '--k': l.ink }" aria-hidden="true"><svg viewBox="0 0 12 12" v-html="glyphInner(l.icon)" /></span>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { LAYERS } from '~/lib/layers'
import { glyphInner } from '~/lib/glyphs'
</script>
