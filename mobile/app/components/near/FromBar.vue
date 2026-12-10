<script setup lang="ts">
// The "Places near" field with its suggestion panel and, once a start point is chosen, its distance card (ux.md S-06).
// A combobox: the field owns focus, Up and Down move through the rows (wrapping), Enter takes one, Escape closes.
// Nothing is sent anywhere while typing: `input` tells the page what was typed so it can look in the places it
// already holds; the town and postcode lookup is made only when the lookup row is chosen or Enter is pressed with
// no row highlighted (D-UX-25).
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import type { Units } from '@rocks/core/format'
import { LAYER } from '@rocks/core/nav'
import type { GeoHit } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import MiniPin from '~/components/list/MiniPin.vue'
import { useUiStore } from '~/stores/ui'
import DistanceCard from './DistanceCard.vue'
import { LOOKUP_MIN_CHARS, moveActive, rowEnabled, suggestRows } from './suggest'
import type { LocalPlace, SuggestRow } from './suggest'

export type StartPoint =
  | { kind: 'mine' }
  | { kind: 'place'; id: string; label: string; lat5: number; lon5: number }
  | { kind: 'hit'; label: string; lat: number; lon: number }

export interface LookupRequest {
  text: string
  /** Enter with no row highlighted: take the first result when it arrives. */
  pickFirst: boolean
}

const props = defineProps<{
  /** The chosen start point, if any: the card is drawn for it. */
  near: { name: string; waiting: boolean } | null
  stepIndex: number
  units: Units
  local: readonly LocalPlace[]
  /** Results of the explicit lookup for the text typed, or null when none was made. */
  hits: readonly GeoHit[] | null
  status: 'idle' | 'looking' | 'none' | 'failed'
  online: boolean
}>()
const emit = defineEmits<{
  input: [text: string]
  'pick-start': [point: StartPoint]
  lookup: [request: LookupRequest]
  clear: []
  step: [index: number]
  commit: [index: number]
}>()
const text = defineModel<string>('text', { default: '' })

const ui = useUiStore()
// While a position is picked on the map (ux.md S-12, pick mode: correcting a place's position or placing a new one) the
// distance card is not drawn: it lay over the top of the map the person is trying to see. The start point and its
// distance are kept; the card is back when pick mode closes.
const picking = computed(() => ui.has(LAYER.PICK))
const uid = useId()
const listId = `from-list-${uid}`
const input = ref<HTMLInputElement | null>(null)
const open = ref(false)
const active = ref(-1)

const rows = computed<SuggestRow[]>(() => suggestRows({ text: text.value, local: props.local, hits: props.hits, online: props.online }))
const showPanel = computed(() => open.value && (rows.value.length > 0 || props.status !== 'idle'))
const optionId = (i: number): string => `${listId}-${i}`
/** The words over the first place row and the first found town or postcode, so the two kinds are told apart. */
function headingFor(i: number): string {
  const row = rows.value[i]
  const before = rows.value[i - 1]
  if (row?.kind === 'place' && before?.kind !== 'place') return t('near.places_head')
  if (row?.kind === 'hit' && before?.kind !== 'hit') return t('near.results_head')
  return ''
}
const statusText = computed(() => {
  switch (props.status) {
    case 'looking': return t('near.looking')
    case 'none': return t('near.none')
    case 'failed': return t('near.failed')
    default: return ''
  }
})

function openPanel(): void {
  if (open.value) return
  open.value = true
  active.value = -1
  // Back closes the panel first (ux.md 1.2 row 2), so the panel takes an entry on the layer stack like any layer.
  ui.openLayer('suggest', { key: 'from' })
}
function closePanel(): void {
  if (!open.value) return
  open.value = false
  active.value = -1
  ui.closeLayer('suggest', 'from')
}
// Back (or anything else) took the entry away: the panel goes with it and the text stays.
watch(
  () => ui.has('suggest', 'from'),
  (still) => {
    if (!still && open.value) {
      open.value = false
      active.value = -1
    }
  },
)
onBeforeUnmount(() => {
  if (open.value) ui.closeLayer('suggest', 'from')
})

function typed(e: Event): void {
  text.value = (e.target as HTMLInputElement).value
  emit('input', text.value)
  openPanel()
}

/** A start point was chosen: the panel closes and the keyboard goes away, so the map and the card can be seen. */
function picked(): void {
  closePanel()
  input.value?.blur()
}
// A start point taken by Enter arrives later, from the lookup's first answer: the panel closes and the field lets go then.
watch(
  () => props.near?.name,
  (name, before) => {
    if (name !== undefined && name !== before) picked()
  },
)

function choose(row: SuggestRow): void {
  if (!rowEnabled(row)) return
  switch (row.kind) {
    case 'mine':
      emit('pick-start', { kind: 'mine' })
      picked()
      break
    case 'place':
      emit('pick-start', { kind: 'place', id: row.place.id, label: row.place.name, lat5: row.place.lat5, lon5: row.place.lon5 })
      picked()
      break
    case 'hit':
      emit('pick-start', { kind: 'hit', label: row.hit.label, lat: row.hit.lat, lon: row.hit.lon })
      picked()
      break
    case 'lookup':
      emit('lookup', { text: row.text, pickFirst: false })
      break
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    openPanel()
    active.value = moveActive(active.value, rows.value.length, e.key)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const row = rows.value[active.value]
    if (row !== undefined) choose(row)
    else if (props.online && text.value.trim().length >= LOOKUP_MIN_CHARS) emit('lookup', { text: text.value.trim(), pickFirst: true })
  } else if (e.key === 'Escape' && open.value) {
    e.preventDefault()
    e.stopPropagation()
    closePanel()
  }
}

function clearField(): void {
  text.value = ''
  emit('input', '')
  emit('clear')
  void nextTick(() => input.value?.focus())
}
</script>

<template>
  <div class="from" data-testid="from-bar">
    <div class="field">
      <Icon name="search" :size="20" class="field-icon" />
      <input
        ref="input" type="text" class="field-input" data-testid="from-field" role="combobox" autocomplete="off" autocapitalize="off" spellcheck="false"
        enterkeyhint="search" :value="text" :placeholder="t('near.placeholder')" :aria-label="t('near.label')"
        aria-autocomplete="list" :aria-controls="listId" :aria-expanded="showPanel"
        :aria-activedescendant="active >= 0 ? optionId(active) : undefined"
        @input="typed" @focus="openPanel" @keydown="onKey"
      />
      <button v-if="text !== ''" type="button" class="field-clear" data-testid="near-clear-field" :aria-label="t('near.clear_field')" @click="clearField">
        <Icon name="close" :size="20" />
      </button>
    </div>
    <p class="status" role="status" aria-live="polite" data-testid="from-status">{{ statusText }}</p>
    <ul v-show="showPanel" :id="listId" class="panel" role="listbox" :aria-label="t('near.suggestions')" data-testid="from-suggestions">
      <li v-if="text.trim() === ''" class="hint" role="presentation">{{ t('near.hint') }}</li>
      <template v-for="(row, i) in rows" :key="`${row.kind}-${i}`">
      <li v-if="headingFor(i)" role="presentation" class="group-title" :data-testid="`from-head-${row.kind}`">{{ headingFor(i) }}</li>
      <li
        :id="optionId(i)" role="option" class="option"
        :class="{ active: i === active, disabled: !rowEnabled(row) }" :aria-selected="i === active" :aria-disabled="!rowEnabled(row)"
        :data-testid="`from-option-${row.kind}`" @mousedown.prevent @click="choose(row)"
      >
        <template v-if="row.kind === 'mine'">
          <Icon name="locate" :size="20" class="opt-icon" />
          <span class="opt-text"><span class="opt-name">{{ t('near.mine') }}</span><span class="opt-sub">{{ t('near.mine_sub') }}</span></span>
        </template>
        <template v-else-if="row.kind === 'place'">
          <MiniPin :icon="row.place.icon" :colour="row.place.color" :ink="row.place.ink" class="opt-icon" />
          <span class="opt-text"><span class="opt-name">{{ row.place.name }}</span><span class="opt-sub">{{ row.place.sub }}</span></span>
        </template>
        <template v-else-if="row.kind === 'lookup'">
          <Icon name="search" :size="20" class="opt-icon" />
          <span class="opt-text">
            <span class="opt-name">{{ t('near.lookup', { text: row.text }) }}</span>
            <span class="opt-sub">{{ row.disabled ? t('near.lookup_offline_sub') : t('near.lookup_sub') }}</span>
          </span>
        </template>
        <template v-else>
          <Icon name="locate" :size="20" class="opt-icon" />
          <span class="opt-text"><span class="opt-name">{{ row.hit.label }}</span><span v-if="row.hit.detail" class="opt-sub">{{ row.hit.detail }}</span></span>
        </template>
      </li>
      </template>
    </ul>
    <DistanceCard
      v-if="near && !picking" :name="near.name" :waiting="near.waiting" :step-index="stepIndex" :units="units"
      @step="(i) => emit('step', i)" @commit="(i) => emit('commit', i)" @clear="emit('clear')"
    />
  </div>
</template>

<style scoped>
.from { position: relative; flex: 1; min-width: 0; }
.field {
  display: flex; align-items: center; min-height: var(--target); padding: 0 var(--s-3) 0 var(--s-5); gap: var(--s-3);
  background: var(--panel); color: var(--ink); border: 1px solid var(--edge); border-radius: var(--r-panel); box-shadow: var(--shadow-float);
}
.field-icon { color: var(--muted); }
.field-input { flex: 1; min-width: 0; min-height: var(--target); border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--fs-input); outline: none; }
.field:focus-within { outline: var(--focus-ring) solid var(--sand); outline-offset: var(--focus-offset); }
.field-clear { flex: none; min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center; border: 0; background: transparent; color: var(--ink); }
.status { margin: 0; min-height: 0; padding: 0 var(--s-5); color: var(--ink); font-size: var(--fs-small); }
.status:empty { display: none; }
.panel {
  list-style: none; margin: var(--s-2) 0 0; padding: 0; background: var(--panel); color: var(--ink);
  border: 1px solid var(--edge); border-radius: var(--r-panel); box-shadow: var(--shadow-float);
  /* The rows scroll inside the screen, above the advertisement and the keyboard, rather than running off its bottom. */
  max-height: calc(100dvh - var(--ad-slot-h, 0px) - var(--safe-top, 0px) - 7rem); overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain;
}
.hint { padding: var(--s-3) var(--s-5); color: var(--muted); font-size: var(--fs-small); }
.option { display: flex; align-items: center; gap: var(--s-5); min-height: var(--row); padding: var(--s-2) var(--s-5); border-top: 1px solid var(--rule); }
.option.active { background: var(--bg); outline: var(--focus-ring) solid var(--sand); outline-offset: calc(-1 * var(--focus-ring)); }
.option.disabled { color: var(--muted); }
.group-title { padding: var(--s-2) var(--s-5); border-top: 1px solid var(--rule); color: var(--muted); font-size: var(--fs-label); letter-spacing: var(--ls-label); text-transform: uppercase; }
.opt-icon { flex: none; }
.opt-text { display: flex; flex-direction: column; min-width: 0; }
.opt-name { font-weight: 500; }
.opt-sub { color: var(--muted); font-size: var(--fs-small); }
</style>
