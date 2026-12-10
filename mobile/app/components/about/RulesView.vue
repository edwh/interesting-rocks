<script setup lang="ts">
// The rules for photos in the app (photos.md 9.3, ux.md appendix: the same words as the server's /rules, `page.rules.*`),
// with the owner's contact. The page's own heading is the title (page.rules.title).
import { t } from '@rocks/core/text'

defineProps<{ contact: string }>()
</script>

<template>
  <article class="rules" data-testid="rules">
    <p data-testid="rules-own">{{ t('page.rules.own') }}</p>
    <p>{{ t('page.rules.place') }}</p>
    <p>{{ t('page.rules.people') }}</p>
    <p>{{ t('page.rules.private') }}</p>
    <p>{{ t('page.rules.content') }}</p>
    <p>{{ t('page.rules.name') }}</p>
    <p>{{ t('page.rules.enforce') }}</p>
    <p data-testid="rules-report">{{ t('page.rules.report', { contact }) }}</p>
  </article>
</template>

<style scoped>
.rules { font-size: var(--fs-body); line-height: var(--lh-body); max-width: 40rem; }
.rules p { margin: 0 0 var(--s-3); }
</style>
