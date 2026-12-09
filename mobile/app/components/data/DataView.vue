<script setup lang="ts">
// S-19 Places on this phone (ux.md), drawn: what is on the phone (how many places, from when, how big), "Check for
// updates" and what the update machine is doing (the words of updateWords.ts: checking, the offer with its size and
// Update now, a determinate bar with the phase, each failure with Try again), the update choice, and the saved places
// that left the map with their choices. Everything it shows comes in as props; everything the person does goes out.
import { computed } from 'vue'
import { fmtDate, fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { DataMode } from '~/lib/settings'
import type { GonePlace } from '~/lib/data/dataService'
import SegmentedControl from '~/components/settings/SegmentedControl.vue'
import GonePlaceRow from './GonePlaceRow.vue'
import { fmtMegabytes } from './updateWords'
import type { DataLine } from './updateWords'

export interface PickerRow {
  id: string
  name: string
  layerName: string
  distance: string
}

const props = defineProps<{
  count: number | null
  dataDate: string | null
  sizeBytes: number | null
  line: DataLine
  /** The machine is checking, downloading or switching: no second check. */
  busy: boolean
  mode: DataMode
  gone: readonly GonePlace[]
  layerName: (key: string) => string
  /** The places offered for Relink of the row `forId`, or null when no choice is open. */
  picker: { forId: string; rows: readonly PickerRow[] } | null
}>()
const emit = defineEmits<{
  check: []
  update: []
  later: []
  retry: []
  mode: [value: DataMode]
  keep: [place: GonePlace]
  find: [place: GonePlace]
  relink: [place: GonePlace]
  confirm: [place: GonePlace]
  reject: [place: GonePlace]
  pick: [id: string]
  cancelPick: []
}>()

const modes = computed(() => [
  { value: 'auto' as DataMode, label: t('data.mode_auto') },
  { value: 'ask' as DataMode, label: t('data.mode_ask') },
])
const text = computed(() => (props.line.kind === 'none' ? '' : props.line.text))
const pct = computed(() => (props.line.kind === 'busy' ? props.line.pct : null))
</script>

<template>
  <div class="data" data-testid="data-page">
    <div class="data-status" data-testid="data-status">
      <template v-if="count === null">{{ t('common.loading') }}</template>
      <template v-else>
        <p class="data-count">{{ t('data.count', { n: fmtNumber(count) }) }}</p>
        <p class="data-meta">
          <span v-if="dataDate">{{ t('data.version', { date: fmtDate(dataDate, 'long') }) }}</span>
          <span v-if="dataDate && sizeBytes !== null"> · </span>
          <span v-if="sizeBytes !== null">{{ t('data.size', { size: fmtMegabytes(sizeBytes) }) }}</span>
        </p>
      </template>
    </div>

    <button type="button" class="data-btn" data-testid="data-check" :disabled="busy" @click="emit('check')">{{ t('data.check') }}</button>

    <div class="data-state">
      <p role="status" class="data-line" data-testid="data-line">{{ text }}</p>
      <div
        v-if="pct !== null"
        class="data-bar"
        role="progressbar"
        data-testid="data-progress"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="pct"
        :aria-valuetext="text"
      >
        <div class="data-bar-fill" :style="{ width: `${pct}%` }" />
      </div>
      <div v-if="line.kind === 'offer'" class="data-actions">
        <button type="button" class="data-btn data-primary" data-testid="data-update" @click="emit('update')">{{ t('data.update') }}</button>
        <button type="button" class="data-btn" data-testid="data-later" @click="emit('later')">{{ t('data.later') }}</button>
      </div>
      <div v-if="line.kind === 'failed'" class="data-actions">
        <button type="button" class="data-btn" data-testid="data-retry" @click="emit('retry')">{{ t('data.retry') }}</button>
      </div>
    </div>

    <SegmentedControl :legend="t('data.mode')" :options="modes" :model-value="mode" testid="data-mode" @update:model-value="(v) => emit('mode', v)" />
    <p class="data-hint">{{ t('data.mode_hint') }}</p>

    <section v-if="gone.length > 0" class="data-gone" data-testid="data-gone" aria-labelledby="data-gone-head">
      <h2 id="data-gone-head" class="data-gone-head">{{ t('data.gone.head') }}</h2>
      <p class="data-hint">{{ t('data.gone.hint') }}</p>
      <ul class="data-gone-list">
        <template v-for="g in gone" :key="`${g.kind}:${g.id}`">
          <GonePlaceRow
            :place="g"
            :layer-name="layerName(g.layer)"
            @keep="emit('keep', g)"
            @find="emit('find', g)"
            @relink="emit('relink', g)"
            @confirm="emit('confirm', g)"
            @reject="emit('reject', g)"
          />
          <li v-if="picker !== null && picker.forId === g.id" class="relink" data-testid="relink-picker">
            <p class="relink-head">{{ t('data.gone.relink_pick') }}</p>
            <p v-if="picker.rows.length === 0" class="data-hint relink-none" data-testid="relink-none">{{ t('data.gone.relink_none') }}</p>
            <ul v-else class="relink-list">
              <li v-for="r in picker.rows" :key="r.id">
                <button type="button" class="relink-row" :data-testid="`relink-pick-${r.id}`" @click="emit('pick', r.id)">
                  <span class="relink-name">{{ r.name }}</span>
                  <span class="relink-meta">{{ r.layerName }} · {{ r.distance }}</span>
                </button>
              </li>
            </ul>
            <button type="button" class="data-btn" data-testid="relink-cancel" @click="emit('cancelPick')">{{ t('common.cancel') }}</button>
          </li>
        </template>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.data { font-size: var(--fs-body); line-height: var(--lh-body); }
.data-status { margin-bottom: var(--s-4); }
.data-count { margin: 0; font-family: var(--serif); font-size: var(--fs-place-name); line-height: var(--lh-place-name); }
.data-meta { margin: var(--s-1) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.data-btn {
  min-height: var(--target); padding: 0 var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
.data-primary { border-color: var(--ink); font-weight: 600; }
.data-state { margin: var(--s-3) 0 var(--s-5); }
.data-line { min-height: var(--lh-body); margin: 0; }
.data-bar { height: 6px; margin-top: var(--s-2); border-radius: 3px; background: var(--edge); overflow: hidden; }
.data-bar-fill { height: 100%; background: var(--ink); }
.data-actions { display: flex; flex-wrap: wrap; gap: var(--s-2); margin-top: var(--s-2); }
.data-hint { margin: calc(-1 * var(--s-2)) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.data-gone { margin-top: var(--s-6, 24px); }
.data-gone-head { margin: 0 0 var(--s-3); font-size: var(--fs-body); font-weight: 600; }
.data-gone .data-hint { margin: 0 0 var(--s-2); }
.data-gone-list { margin: 0; padding: 0; }
.relink { list-style: none; padding: var(--s-2) 0 var(--s-3); }
.relink-head { margin: 0 0 var(--s-2); font-weight: 600; }
.relink-list { margin: 0 0 var(--s-2); padding: 0; list-style: none; }
.data-gone .relink-none { margin: 0 0 var(--s-2); }
.relink-row {
  display: flex; flex-direction: column; align-items: flex-start; width: 100%; min-height: var(--target);
  padding: var(--s-2) 0; border: 0; border-top: 1px solid var(--edge); background: none; color: var(--ink); font: inherit; text-align: left;
}
.relink-meta { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
