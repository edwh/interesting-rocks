<script setup lang="ts">
// "Recent visits" on the place card (ux.md S-08): the community status of the place in words, from the cache with its date, so
// it shows offline too. The words are core's (communityView, communityLines); this draws them. Never names. With no server
// address the card does not draw this at all.
import { t } from '@rocks/core/text'
import type { CommunityView } from '@rocks/core/reports'

defineProps<{ view: CommunityView }>()
</script>

<template>
  <section class="community" data-testid="card-community" :data-kind="view.kind" aria-live="polite">
    <h3 class="head">{{ t('card.community.head') }}</h3>
    <template v-if="view.kind === 'lines'">
      <p v-for="(line, i) in view.lines" :key="i" class="line" data-testid="card-community-line">{{ line }}</p>
    </template>
    <p v-else-if="view.kind === 'none'" class="line" data-testid="card-community-none">{{ t('card.community.none') }}</p>
    <p v-else-if="view.kind === 'offline'" class="muted" data-testid="card-community-offline">{{ t('card.community.offline') }}</p>
    <p v-else class="muted" data-testid="card-community-checking">{{ t('card.community.checking') }}</p>
    <p v-if="(view.kind === 'lines' || view.kind === 'none') && view.checked" class="muted" data-testid="card-community-checked">{{ view.checked }}</p>
  </section>
</template>

<style scoped>
.community { margin: var(--s-5) 0; }
.head {
  margin: 0 0 var(--s-2); text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label); color: var(--muted);
  font-weight: 600;
}
.line { margin: 0 0 var(--s-1); max-width: 62ch; font-size: var(--fs-body); line-height: var(--lh-body); }
.muted { margin: 0 0 var(--s-1); color: var(--muted); font-size: var(--fs-small); }
</style>
