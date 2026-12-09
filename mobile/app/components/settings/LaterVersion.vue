<script setup lang="ts">
// SEAM: the stand-in for screens that arrive in later milestones (decisions.md build order): Nearby alerts (M2),
// Account (M4) and Suggest a data source (M4). It says plainly, with the catalogue's own words, why the screen
// does nothing in this version: alerts are off; account and suggestions need a server this copy does not have.
// Replace each use with the real screen when it is built; nothing else depends on this file.
import { computed } from 'vue'
import { t } from '@rocks/core/text'
import { LATER_WORDS } from './later'
import type { LaterWhat } from './later'

const props = defineProps<{ what: LaterWhat }>()
const words = computed(() => LATER_WORDS[props.what])
</script>

<template>
  <div class="later" data-testid="later-version" :data-later="what">
    <p v-for="key in words.body" :key="key" class="later-line">{{ t(key) }}</p>
  </div>
</template>

<style scoped>
.later { font-size: var(--fs-body); line-height: var(--lh-body); }
.later-line { margin: 0 0 var(--s-3); }
</style>
