<script setup lang="ts">
// The privacy notice (ux.md S-21), drawn from its Markdown with ordinary elements. The page's own heading is the
// title, so the notice's "# " line is not drawn again.
import { computed } from 'vue'
import { parsePrivacy } from './privacy'

const props = defineProps<{ md: string }>()
const blocks = computed(() => parsePrivacy(props.md).filter((b) => b.kind !== 'title'))
</script>

<template>
  <article class="privacy" data-testid="privacy-notice">
    <template v-for="(b, i) in blocks" :key="i">
      <h2 v-if="b.kind === 'heading'" class="privacy-head">{{ b.text }}</h2>
      <p v-else-if="b.kind === 'para'" class="privacy-para">{{ b.text }}</p>
      <ul v-else-if="b.kind === 'list'" class="privacy-list">
        <li v-for="(item, j) in b.items" :key="j">{{ item }}</li>
      </ul>
    </template>
  </article>
</template>

<style scoped>
.privacy { font-size: var(--fs-body); line-height: var(--lh-body); max-width: 40rem; }
.privacy-head { margin: var(--s-5) 0 var(--s-2); font-family: var(--serif); font-size: var(--fs-place-name); line-height: var(--lh-place-name); }
.privacy-para { margin: 0 0 var(--s-3); }
.privacy-list { margin: 0 0 var(--s-3); padding-left: var(--s-5); }
.privacy-list li { margin-bottom: var(--s-2); }
</style>
