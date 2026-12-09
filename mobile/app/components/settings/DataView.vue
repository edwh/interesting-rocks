<script setup lang="ts">
// S-19 Places on this phone (ux.md), as this milestone builds it: the status line (how many places, from when,
// how big) and "Check for updates" with its answer. The download, the auto-download choice and the places that
// left the map arrive with updates over the network (decisions.md, M4).
import { computed } from 'vue'
import { fmtDate, fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import { checkLine, fmtSize } from './dataWords'
import type { CheckState } from './dataWords'

const props = defineProps<{ count: number | null; dataDate: string | null; sizeBytes: number | null; state: CheckState }>()
const emit = defineEmits<{ check: [] }>()

const line = computed(() => checkLine(props.state))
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
          <span v-if="sizeBytes !== null">{{ t('data.size', { size: fmtSize(sizeBytes) }) }}</span>
        </p>
      </template>
    </div>
    <button type="button" class="data-check" data-testid="data-check" :disabled="state.kind === 'checking'" @click="emit('check')">
      {{ t('data.check') }}
    </button>
    <p role="status" class="data-line">{{ line ?? '' }}</p>
  </div>
</template>

<style scoped>
.data { font-size: var(--fs-body); line-height: var(--lh-body); }
.data-status { margin-bottom: var(--s-4); }
.data-count { margin: 0; font-family: var(--serif); font-size: var(--fs-place-name); line-height: var(--lh-place-name); }
.data-meta { margin: var(--s-1) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.data-check {
  min-height: var(--target); padding: 0 var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
.data-line { min-height: var(--lh-body); margin: var(--s-3) 0 0; }
</style>
