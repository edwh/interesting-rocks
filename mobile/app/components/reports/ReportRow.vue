<script setup lang="ts">
// One report in My reports and in "Your reports on this place" (ux.md S-13): the place, the status word, the one-line summary
// and the date, the line that explains the status, the owner's answer for each reviewed part, and the buttons its status
// allows. It emits and never writes.
import { computed } from 'vue'
import { fmtDate } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import { actionsFor, explainText, partRows, rowSr, statusWord, type ReportAction } from '~/lib/reports/myReports'
import type { ReportItem } from '~/lib/reports/service'
import OwnPhotos from '~/components/photos/OwnPhotos.vue'

const props = withDefaults(
  defineProps<{
    item: ReportItem
    online: boolean
    /** The place's name and "Open the place" (My reports); the card's own list leaves both out. */
    showPlace?: boolean
    /** The buttons its status allows (My reports); the card's list is for reading. */
    withActions?: boolean
  }>(),
  { showPlace: true, withActions: true },
)
const emit = defineEmits<{ action: [action: ReportAction, item: ReportItem]; 'open-place': [placeId: string] }>()

const actions = computed(() => (props.withActions ? actionsFor(props.item, { online: props.online }) : []))
const parts = computed(() => partRows(props.item))
const explain = computed(() => explainText(props.item))
const date = computed(() => (props.item.day ? fmtDate(props.item.day, 'short') : ''))
const LABEL: Record<ReportAction, () => string> = {
  continue: () => t('card.log'),
  send_now: () => t('reports.send_now'),
  signin: () => t('reports.signin'),
  withdraw: () => t('report.withdraw'),
  delete: () => t('report.delete'),
}
</script>

<template>
  <li class="report" :data-testid="`report-${item.id}`" :data-status="item.status">
    <div class="top" :aria-label="rowSr(item)">
      <span v-if="showPlace" class="name">{{ item.name }}</span>
      <span class="status" :class="`s-${item.status}`" data-testid="report-status">{{ statusWord(item.status) }}</span>
    </div>
    <div class="sub">
      <span class="summary" data-testid="report-summary">{{ item.summary }}</span>
      <span class="date">{{ date }}</span>
    </div>
    <p v-if="explain" class="explain" data-testid="report-explain">{{ explain }}</p>
    <dl v-if="parts.length" class="parts" data-testid="report-parts">
      <template v-for="p in parts" :key="p.part">
        <dt>{{ p.label }}</dt>
        <dd :data-testid="`report-part-${p.part}`">{{ p.review }}</dd>
      </template>
    </dl>
    <!-- the report's own photos, in every state, in My reports (photos.md section 2 step 7); nothing while photos are off -->
    <OwnPhotos v-if="showPlace && item.kind === 'report'" class="photos" :report-client-id="item.id" :heading="t('log.photo.head')" />
    <div v-if="actions.length || showPlace" class="btns">
      <button
        v-for="a in actions"
        :key="a"
        type="button"
        class="btn"
        :class="{ danger: a === 'withdraw' || a === 'delete' }"
        :data-testid="`report-${a}`"
        @click="emit('action', a, item)"
      >
        {{ LABEL[a]() }}
      </button>
      <button v-if="showPlace" type="button" class="link" data-testid="report-open-place" @click="emit('open-place', item.placeId)">{{ t('reports.open_place') }}</button>
    </div>
  </li>
</template>

<style scoped>
.report { list-style: none; padding: var(--s-5) 0; border-bottom: 1px solid var(--rule); }
.top, .sub { display: flex; justify-content: space-between; gap: var(--s-3); align-items: baseline; }
.name { font-weight: 600; }
.status { font-size: var(--fs-small); color: var(--muted); text-align: right; }
.s-failed { color: var(--limited-text); }
.summary, .date { font-size: var(--fs-small); color: var(--muted); }
.explain { margin: var(--s-2) 0; font-size: var(--fs-small); }
.parts { display: grid; grid-template-columns: auto 1fr; gap: var(--s-1) var(--s-5); margin: var(--s-2) 0; font-size: var(--fs-small); }
.parts dt { color: var(--muted); }
.parts dd { margin: 0; }
.photos { margin: var(--s-3) 0 0; }
.btns { display: flex; flex-wrap: wrap; gap: var(--s-3); margin-top: var(--s-3); align-items: center; }
.btn {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit;
}
.btn.danger { color: var(--danger); }
.link { border: 0; background: transparent; color: inherit; text-decoration: underline; min-height: var(--target); font: inherit; }
</style>
