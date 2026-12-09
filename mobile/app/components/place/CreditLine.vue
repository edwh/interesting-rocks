<script setup lang="ts">
// The photo credit, "Photo: Jane Doe, CC BY-SA 2.0, via Geograph", with the artist, the licence and the host
// linked where they have a page (ux.md S-08, WEB-071). The credit is always shown with a photo, online or not.
import type { CardPhoto } from '~/lib/place/card-model'
import ExtLink from './ExtLink.vue'

defineProps<{ credit: CardPhoto['credit'] }>()
</script>

<template>
  <p class="credit" data-testid="card-credit">
    <template v-for="(p, i) in credit.parts" :key="i">
      <ExtLink v-if="p.href" :href="p.href">{{ p.text }}</ExtLink>
      <template v-else>{{ p.text }}</template>
    </template>
  </p>
</template>

<style scoped>
.credit { margin: var(--s-2) 0 var(--s-4); font-size: var(--fs-caption); line-height: var(--lh-caption); color: var(--muted); }
</style>
