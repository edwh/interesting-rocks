<script setup lang="ts">
// The rules in the app (photos.md 9.3, ux.md appendix: the same words as the server's /rules, `page.rules.*`), with the
// owner's contact. The page's own heading is the title (page.rules.title). The parts for places and for comments follow the
// photos' while the server has each on (new-places.md 6, comments.md 6), as the server's page does.
import { t } from '@rocks/core/text'

withDefaults(defineProps<{ contact: string; places?: boolean; comments?: boolean }>(), { places: false, comments: false })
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
    <section v-if="places" data-testid="rules-places">
      <h3>{{ t('page.rules.places_head') }}</h3>
      <p>{{ t('page.rules.places_seen') }}</p>
      <p>{{ t('page.rules.places_private') }}</p>
      <p>{{ t('page.rules.places_copy') }}</p>
      <p>{{ t('page.rules.places_enforce') }}</p>
      <p>{{ t('page.rules.places_report') }}</p>
    </section>
    <section v-if="comments" data-testid="rules-comments">
      <h3>{{ t('page.rules.comments_head') }}</h3>
      <p>{{ t('page.rules.comments_own') }}</p>
      <p>{{ t('page.rules.comments_people') }}</p>
      <p>{{ t('page.rules.comments_safe') }}</p>
      <p>{{ t('page.rules.comments_content') }}</p>
      <p>{{ t('page.rules.comments_enforce') }}</p>
      <p>{{ t('page.rules.comments_report', { contact }) }}</p>
    </section>
  </article>
</template>

<style scoped>
.rules { font-size: var(--fs-body); line-height: var(--lh-body); max-width: 40rem; }
.rules p { margin: 0 0 var(--s-3); }
.rules h3 { margin: var(--s-5) 0 var(--s-2); font-size: var(--fs-body); }
</style>
