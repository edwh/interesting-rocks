<script setup lang="ts">
// The Milestone Society's credit (ux.md S-08 and S-21): its logo and name, the record's number, its copyright with the date
// its data was revised, and a link to its website. It stands on the card of each of the Society's records, and at the head of
// Credits with the Society's story in the slot, and the page's own link in the other. What the Society asks for is in core's
// places/society.ts.
import { SOCIETY } from '@rocks/core/places'
import { t } from '@rocks/core/text'
import logo from '~/assets/images/milestone-society-logo.png'
import ExtLink from './ExtLink.vue'

defineProps<{
  /** The Society's own number for the record; '' or absent where there is no one record. */
  record?: string
  /** When the Society revised the data, as the layer's credit says it; '' when it does not. */
  revised: string
  big?: boolean
}>()
const society = SOCIETY.name
</script>

<template>
  <aside class="society" :class="{ big }" data-testid="society-credit">
    <!-- the name is beside it, so a screen reader is not told twice -->
    <span class="logo"><img :src="logo" alt="" :width="big ? 47 : 26" :height="big ? 68 : 38" /></span>
    <div class="words">
      <slot>
        <p class="from">{{ t('card.society.from', { society }) }}</p>
        <p v-if="record">{{ t('card.society.record', { id: record }) }}</p>
      </slot>
      <p class="small">
        {{ revised ? t('card.society.data', { society, date: revised }) : t('card.society.data_undated', { society }) }}
        <slot name="link"><ExtLink :href="SOCIETY.url">{{ SOCIETY.shortUrl }}</ExtLink></slot>
      </p>
    </div>
  </aside>
</template>

<style scoped>
.society {
  display: flex; gap: var(--s-4); align-items: flex-start; max-width: 62ch; margin: 0 0 var(--s-5); padding: var(--s-4);
  border: 1px solid var(--rule); border-radius: var(--r-panel);
}
.society p { margin: 0 0 var(--s-1); font-size: var(--fs-small); line-height: var(--lh-small); overflow-wrap: anywhere; }
.society .from { font-weight: 600; }
.society .small { margin-bottom: 0; font-size: var(--fs-caption); line-height: var(--lh-caption); color: var(--muted); }
.words { min-width: 0; }
/* The logo stays black on white in the dark look too, as the Society's logo policy asks. */
.logo { flex: none; display: block; padding: 3px; border-radius: var(--s-1); background: var(--logo-ground); line-height: 0; }
.big { padding: var(--s-5); }
.big p { margin-bottom: var(--s-3); font-size: var(--fs-body); line-height: var(--lh-body); }
.big .small { font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
