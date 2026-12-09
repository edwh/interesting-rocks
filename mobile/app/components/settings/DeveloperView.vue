<script setup lang="ts">
// S-23 Developer corner (ux.md; architecture.md section 4): the server and places data addresses (checked by the
// URL rules for this build), the addresses in effect and where each came from, test the connection, check for new
// places now, put the bundled places back, and the log with "Copy diagnostics". It sends nothing by itself.
import { computed, reactive, useId, watch } from 'vue'
import { t } from '@rocks/core/text'
import type { AddressKey, AddressOverrides, BuildKind, ConfigSource } from '@rocks/core/config'
import type { LogEntry } from '@rocks/core/ports'
import { addressError } from './devCorner'
import type { AddressErrorKey } from './devCorner'
import LogViewer from './LogViewer.vue'

const props = defineProps<{
  build: BuildKind
  overrides: AddressOverrides
  effective: { key: AddressKey; value: string; source: ConfigSource }[]
  entries: readonly LogEntry[]
  /** The answer to the last button, already in words. */
  status: string | null
  busy: boolean
}>()
const emit = defineEmits<{
  save: [change: { key: AddressKey; value: string }]
  test: []
  'check-data': []
  'reset-places': []
  'copy-log': []
}>()

const uid = useId()
type Field = 'serverUrl' | 'dataUrl'
const fields = computed(() => [
  { key: 'serverUrl' as Field, testid: 'dev-server', label: t('dev.server'), hint: t('dev.server_hint') },
  { key: 'dataUrl' as Field, testid: 'dev-data', label: t('dev.data'), hint: t('dev.data_hint') },
])
const typed = reactive<Record<Field, string>>({ serverUrl: '', dataUrl: '' })
const errors = reactive<Record<Field, AddressErrorKey | null>>({ serverUrl: null, dataUrl: null })
watch(
  () => props.overrides,
  (o) => {
    typed.serverUrl = o.serverUrl ?? ''
    typed.dataUrl = o.dataUrl ?? ''
  },
  { immediate: true },
)

function commit(key: Field): void {
  const value = typed[key].trim()
  errors[key] = addressError(key, value, props.build)
  if (errors[key] === null && value !== (props.overrides[key] ?? null)) emit('save', { key, value })
}

const LABELS: Record<AddressKey, () => string> = {
  serverUrl: () => t('dev.server'),
  dataUrl: () => t('dev.data'),
  tileUrl: () => t('settings.online'),
}
</script>

<template>
  <div class="dev" data-testid="developer">
    <p class="dev-explain">{{ t('dev.explain') }}</p>

    <form v-for="f in fields" :key="f.key" class="dev-field" :data-testid="f.testid" novalidate @submit.prevent="commit(f.key)">
      <label :for="`${uid}-${f.key}`" class="dev-label">{{ f.label }}</label>
      <input
        :id="`${uid}-${f.key}`"
        v-model="typed[f.key]"
        class="dev-input"
        type="url"
        inputmode="url"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        :aria-invalid="errors[f.key] !== null"
        :aria-describedby="`${uid}-${f.key}-hint${errors[f.key] ? ` ${uid}-${f.key}-error` : ''}`"
        @blur="commit(f.key)"
      >
      <p :id="`${uid}-${f.key}-hint`" class="dev-hint">{{ f.hint }}</p>
      <p v-if="errors[f.key]" :id="`${uid}-${f.key}-error`" role="alert" class="dev-error">{{ t(errors[f.key] ?? 'dev.invalid') }}</p>
    </form>

    <ul class="dev-effective" data-testid="dev-effective">
      <li v-for="e in effective" :key="e.key">
        <span class="dev-label">{{ LABELS[e.key]() }}</span>
        <code class="dev-value">{{ e.value || '—' }}</code>
        <code class="dev-source">{{ e.source }}</code>
      </li>
    </ul>

    <p role="status" class="dev-status">{{ status ?? '' }}</p>

    <div class="dev-buttons">
      <button type="button" class="dev-button" data-testid="dev-test" :disabled="busy" @click="emit('test')">{{ t('dev.test') }}</button>
      <button type="button" class="dev-button" data-testid="dev-check" :disabled="busy" @click="emit('check-data')">{{ t('data.check') }}</button>
      <button type="button" class="dev-button" data-testid="dev-reset" :disabled="busy" @click="emit('reset-places')">{{ t('dev.reset_places') }}</button>
      <button type="button" class="dev-button" data-testid="dev-copy" @click="emit('copy-log')">{{ t('dev.copy_log') }}</button>
    </div>

    <LogViewer :entries="entries" />
  </div>
</template>

<style scoped>
.dev { font-size: var(--fs-body); line-height: var(--lh-body); }
.dev-explain { margin: 0 0 var(--s-4); }
.dev-field { margin: 0 0 var(--s-4); }
.dev-label { display: block; font-weight: 500; margin-bottom: var(--s-1); }
.dev-input {
  width: 100%; min-height: var(--target); padding: 0 var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font-family: var(--mono); font-size: var(--fs-input); line-height: var(--lh-input);
}
.dev-input[aria-invalid='true'] { border-color: var(--danger); }
.dev-hint { margin: var(--s-1) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.dev-error { margin: var(--s-1) 0 0; color: var(--danger); font-size: var(--fs-small); line-height: var(--lh-small); }
.dev-effective { list-style: none; margin: 0 0 var(--s-3); padding: 0; }
.dev-effective li { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); padding: var(--s-2) 0; border-bottom: 1px solid var(--rule); }
.dev-value { flex: 1 1 12rem; overflow-wrap: anywhere; font-family: var(--mono); font-size: var(--fs-mono); }
.dev-source { color: var(--muted); font-family: var(--mono); font-size: var(--fs-mono); }
.dev-status { min-height: var(--lh-body); margin: 0 0 var(--s-2); }
.dev-buttons { display: flex; flex-wrap: wrap; gap: var(--s-2); margin-bottom: var(--s-4); }
.dev-button {
  min-height: var(--target); padding: 0 var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
</style>
