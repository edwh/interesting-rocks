<script setup lang="ts">
// My reports (ux.md S-13), drawn from props: the sign-in banner, the offline line and when the news was last checked, then
// "Waiting to send" and "Sent" (50 at a time, then Show more), or the empty line. The page around it (pages/reports/index.vue)
// owns the stores, the dialogs and the server.
import { computed } from 'vue'
import { fmtDate } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import { groupItems, SENT_PAGE, type ReportAction } from '~/lib/reports/myReports'
import type { ReportItem } from '~/lib/reports/service'
import ReportRow from './ReportRow.vue'

const props = withDefaults(
  defineProps<{
    items: readonly ReportItem[]
    configured: boolean
    signedIn: boolean
    online: boolean
    checking?: boolean
    /** When the news was last fetched, epoch ms, or null. */
    newsAt?: number | null
    /** How many of the Sent group to show. */
    sentShown?: number
  }>(),
  { checking: false, newsAt: null, sentShown: SENT_PAGE },
)
const emit = defineEmits<{
  refresh: []
  signin: []
  more: []
  action: [action: ReportAction, item: ReportItem]
  'open-place': [placeId: string]
}>()

const groups = computed(() => groupItems(props.items))
const sent = computed(() => groups.value.sent.slice(0, props.sentShown))
const canRefresh = computed(() => props.configured && props.signedIn)
</script>

<template>
  <div class="mine" data-testid="reports-view">
    <div v-if="canRefresh" class="bar">
      <button type="button" class="btn" data-testid="reports-refresh" :disabled="checking || !online" @click="emit('refresh')">
        {{ checking ? t('reports.refreshing') : t('reports.refresh') }}
      </button>
      <span v-if="newsAt !== null" class="muted" data-testid="reports-last-checked">{{ t('reports.last_checked', { date: fmtDate(newsAt, 'short') }) }}</span>
    </div>
    <div v-if="configured && !signedIn" class="banner" role="region" data-testid="reports-signin-banner">
      <p>{{ t('reports.signin_banner') }}</p>
      <button type="button" class="btn" data-testid="reports-signin" @click="emit('signin')">{{ t('reports.signin') }}</button>
    </div>
    <p v-if="!online" class="muted" data-testid="reports-offline">{{ t('reports.offline') }}</p>

    <p v-if="items.length === 0" class="empty" data-testid="reports-empty">{{ t('reports.empty') }}</p>
    <template v-else>
      <section v-if="groups.waiting.length" data-testid="reports-waiting">
        <h2 class="head">{{ t('reports.waiting_head') }}</h2>
        <ul class="list">
          <ReportRow v-for="i in groups.waiting" :key="i.id" :item="i" :online="online" @action="(a, it) => emit('action', a, it)" @open-place="emit('open-place', $event)" />
        </ul>
      </section>
      <section v-if="groups.sent.length" data-testid="reports-sent">
        <h2 class="head">{{ t('reports.sent_head') }}</h2>
        <ul class="list">
          <ReportRow v-for="i in sent" :key="i.id" :item="i" :online="online" @action="(a, it) => emit('action', a, it)" @open-place="emit('open-place', $event)" />
        </ul>
        <button v-if="groups.sent.length > sent.length" type="button" class="btn more" data-testid="reports-more" @click="emit('more')">{{ t('reports.show_more') }}</button>
      </section>
    </template>
  </div>
</template>

<style scoped>
.mine { display: flex; flex-direction: column; gap: var(--s-3); }
.bar { display: flex; align-items: center; gap: var(--s-5); flex-wrap: wrap; }
.banner { padding: var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-panel); background: var(--panel); }
.banner p { margin: 0 0 var(--s-3); }
.head {
  margin: var(--s-6) 0 0; text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label); color: var(--muted);
}
.list { margin: 0; padding: 0; }
.muted { color: var(--muted); font-size: var(--fs-small); margin: 0; }
.empty { margin: var(--s-8) 0; }
.btn {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit;
}
.more { margin-top: var(--s-5); }
</style>
