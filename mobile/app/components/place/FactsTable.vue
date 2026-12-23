<script setup lang="ts">
// The facts of the place card in the website's order (ux.md S-08). Each row is built by `buildCard`; this only
// draws them: plain text, the last-seen row with its link and its "may have changed" note, the position with its
// Copy button, and the sources as links.
import { t } from '@rocks/core/text'
import type { FactView } from '~/lib/place/card-model'
import ExtLink from './ExtLink.vue'

defineProps<{ facts: FactView[] }>()
const emit = defineEmits<{ 'copy-coordinates': [text: string] }>()
</script>

<template>
  <dl v-if="facts.length" class="facts" data-testid="card-facts">
    <div v-for="f in facts" :key="f.key" class="row" :data-fact="f.key">
      <dt>{{ f.label }}</dt>
      <dd>
        <template v-if="f.value.type === 'text'">{{ f.value.text }}</template>
        <template v-else-if="f.value.type === 'seen'">
          {{ f.value.text }}
          <template v-if="f.value.link"> (<ExtLink :href="f.value.link.href">{{ f.value.link.text }}</ExtLink>)</template>
          <span v-if="f.value.stale" class="stale"> · {{ f.value.staleText }}</span>
        </template>
        <template v-else-if="f.value.type === 'coords'">
          <span class="coords">{{ f.value.text }}</span>
          <button type="button" class="copy" data-testid="card-copy" :aria-label="t('card.copy_sr')" @click="emit('copy-coordinates', (f.value as { copy: string }).copy)">
            {{ t('card.copy') }}
          </button>
        </template>
        <template v-else>
          <template v-for="(s, i) in f.value.items" :key="i">
            <template v-if="i > 0">, </template>
            <ExtLink v-if="s.href" :href="s.href">{{ s.text }}</ExtLink>
            <template v-else>{{ s.text }}</template>
          </template>
        </template>
      </dd>
    </div>
  </dl>
</template>

<style scoped>
.facts { margin: var(--s-5) 0; font-size: var(--fs-body); line-height: var(--lh-body); }
.row { display: grid; grid-template-columns: 7rem 1fr; gap: var(--s-3); padding: var(--s-2) 0; }
dt { color: var(--muted); font-size: var(--fs-small); }
dd { margin: 0; overflow-wrap: anywhere; }
/* The Copy button makes this row a whole target tall: the label sits level with the numbers, not above them. */
.row[data-fact='latlon'] { align-items: center; }
.stale { color: var(--limited-text); }
.coords { font-family: var(--mono); font-size: var(--fs-small); }
.copy {
  min-width: var(--target); min-height: var(--target); margin-left: var(--s-3); padding: 0 var(--s-4);
  border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
}
</style>
