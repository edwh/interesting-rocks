<script setup lang="ts">
// The Log a visit form (ux.md S-12), drawn from props: what happened, then only the rows api.md's part matrix allows for it
// (logModel.visibleRows), the position check, the public warning, the hint and the one button. It never writes: every edit is
// emitted as the whole next state, and Send is emitted only when the checks the person can fix here pass. The layer around it
// (LogVisitLayer) keeps the draft, works out presence and sends.
import { computed, nextTick, onMounted, ref, useId } from 'vue'
import type { Condition, DetailField, Need, Outcome, Presence, ReportAccess, ReportFix } from '@rocks/core/api'
import { fmtDate, type Units } from '@rocks/core/format'
import { isDraftEmpty, setOutcome, type ReportDraft } from '@rocks/core/reports'
import { t, type TextKey } from '@rocks/core/text'
import type { DraftState } from '~/lib/reports/drafts'
import { farLine, positionMode, setPositionMode, type PositionMode } from '~/lib/reports/logFlow'
import {
  DETAIL_FIELDS,
  MAX_DETAILS,
  addDetail,
  dateBounds,
  fixLine,
  glossKind,
  goneState,
  helpFor,
  presenceLine,
  removeDetail,
  sendHint,
  setDetailText,
  showPublicWarning,
  toggleNeed,
  visibleRows,
  type SendContext,
} from '~/lib/reports/logModel'

const props = withDefaults(
  defineProps<{
    name: string
    layerKey: string
    /** Where the map has the place, for the distance of a new position. */
    placePos: readonly [number, number]
    state: DraftState
    /** The person's local today, YYYY-MM-DD. */
    today: string
    /** The band worked out from the latest fix (no coordinates). */
    presence: Presence
    /** A position is being looked for. */
    finding?: boolean
    /** The accuracy of the latest fix, for "Use my position (±n m)"; null with no fix. */
    fixAccuracy?: number | null
    /** The phone's position as the report would carry it (core's reportFix), null with none (decision I-31). */
    fix?: ReportFix | null
    /** The switch "Send my phone's position with this report". */
    sendFix?: boolean
    units: Units
    send: SendContext
    busy?: boolean
    /** The place is already on the visited list: "Also mark it visited" is not offered. */
    alreadyVisited?: boolean
    /** Words from the last Send (a refusal, a draft issue), shown above the button. */
    error?: string | null
    /** Words about the last proposed position (too rough, too small, too far). */
    positionMessage?: string | null
    /**
     * `visit`: the "Add more info" step after Mark as visited (decision I-70). The visit is found and its day is the mark's,
     * so neither is asked; nothing entered, the one button is Skip, which still sends the visit.
     * `edit`: the lower part of "Edit my visit" (S-12b), under the date, the photos and the comment; the one button is Save.
     */
    flow?: 'report' | 'visit' | 'edit'
    /** The visit flow has photos to send with it: "Your photos are sent either way". */
    photosGoing?: boolean
    /** Comments are on: the visit flow has asked for one already, so it does not ask for a note as well (ux.md S-12a). */
    commentsOn?: boolean
  }>(),
  {
    finding: false, fixAccuracy: null, fix: null, sendFix: true, busy: false, alreadyVisited: false, error: null, positionMessage: null,
    flow: 'report', photosGoing: false, commentsOn: false,
  },
)
const emit = defineEmits<{
  change: [state: DraftState]
  send: []
  'use-mine': []
  pick: []
  'check-position': []
  'send-fix': [on: boolean]
}>()

const uid = useId()
const d = computed(() => props.state.draft)
const rows = computed(() => new Set(visibleRows(d.value.outcome)))
const outcomeGroup = ref<HTMLElement | null>(null)
const cleared = ref(false)
const tried = ref(false)
const wantFix = ref(false)
const changingDate = ref(false)

const put = (draft: ReportDraft, extra: Partial<DraftState> = {}): void => emit('change', { ...props.state, ...extra, draft })

// ---- what happened ----
const OUTCOMES: readonly Outcome[] = ['found', 'not_found', 'not_looked']
function chooseOutcome(o: Outcome): void {
  if (o === d.value.outcome) return
  // The matrix drops what the new outcome does not allow; "I can show where it is" (a new position) is for a find only.
  const r = setOutcome(d.value, o)
  if (o !== 'found') wantFix.value = false
  cleared.value = r.dropped.length > 0
  put(r.draft)
}

// ---- when ----
const isToday = computed(() => props.state.day === props.today)
const bounds = computed(() => dateBounds(props.today))
const dayText = computed(() => {
  const long = fmtDate(props.state.day, 'long')
  return isToday.value ? t('log.when.today', { date: long }) : t('log.when.on', { date: long })
})
function pickDay(e: Event): void {
  const v = (e.target as HTMLInputElement).value
  if (v === '' || v > bounds.value.max || v < bounds.value.min) return
  put(d.value, { day: v })
}

// ---- the position check ----
const presenceText = computed(() => {
  if (!isToday.value) return t('log.pos.past')
  if (props.presence.band === 'unknown' && props.finding) return t('log.pos.finding')
  const l = presenceLine(props.presence, { units: props.units, dayIsToday: true })
  return t(l.key, l.params)
})
const offerCheck = computed(() => isToday.value && props.presence.band === 'unknown' && !props.finding)

// ---- the phone's own position (decision I-31) ----
const fixRow = computed(() => {
  const f = fixLine(d.value.outcome, props.fix, props.sendFix)
  return f === null ? null : { box: f.box, text: t(f.line.key, f.line.params) }
})

// ---- condition ----
const CONDITIONS: readonly Condition[] = ['good', 'fair', 'poor', 'very_poor', 'cant_tell']
const art = computed(() => glossKind(props.layerKey) === 'art')
const gloss = (c: Condition): string => t(`log.cond.${art.value ? 'gloss_art' : 'gloss'}.${c}` as TextKey)
function chooseCondition(c: Condition): void {
  put({ ...d.value, condition: c })
}

// ---- needs ----
const NEEDS: readonly Need[] = ['repair', 'clean', 'vegetation', 'safety', 'path', 'signage', 'other']
const helps = computed(() => helpFor(d.value.needs))

// ---- gone ----
const gone = computed(() => goneState(props.presence.band, props.finding))

// ---- access ----
const ACCESS: readonly (ReportAccess | 'same')[] = ['same', 'open', 'limited', 'restricted']
function chooseAccess(a: ReportAccess | 'same'): void {
  const next = { ...d.value }
  if (a === 'same') delete next.access
  else next.access = a
  put(next)
}

// ---- position of the pin ----
const mode = computed(() => positionMode(d.value, wantFix.value))
const modes = computed<PositionMode[]>(() => (d.value.outcome === 'found' ? ['ok', 'wrong', 'fixed'] : ['ok', 'wrong']))
function chooseMode(m: PositionMode): void {
  wantFix.value = m === 'fixed'
  put(setPositionMode(d.value, m))
}
/** Takes the chosen position away and stays on "I can show where it is", so another can be chosen. */
function clearPosition(): void {
  wantFix.value = true
  const next = { ...d.value }
  delete next.position
  put(next)
}
const setText = computed(() => {
  const p = d.value.position
  return p === undefined ? '' : t('log.position.set', { lat: p.lat.toFixed(5), lon: p.lon.toFixed(5) })
})
const far = computed(() => {
  const l = farLine(props.placePos, d.value, props.units)
  return l === null ? null : { text: t(l.key, l.params), warn: l.key === 'log.position.far_warn' }
})
const mineLabel = computed(() =>
  props.fixAccuracy === null ? t('pick.mine') : t('log.position.use_mine', { n: Math.max(1, Math.ceil(props.fixAccuracy)) }),
)

// ---- details ----
const FIELDS = computed(() => DETAIL_FIELDS)
const ticked = (f: DetailField): boolean => d.value.details.some((x) => x.field === f)
const detailText = (f: DetailField): string => d.value.details.find((x) => x.field === f)?.text ?? ''
const full = computed(() => d.value.details.length >= MAX_DETAILS)
function tickDetail(f: DetailField, on: boolean): void {
  put(on ? addDetail(d.value, f) : removeDetail(d.value, f))
}
const DETAIL_MAX = 200
/** Counted as typed, in code points, as the server counts (api.md 8.0). */
const codePointLength = (s: string): number => [...s].length
const detailLeft = (f: DetailField): number => DETAIL_MAX - codePointLength(detailText(f))
const missingText = (f: DetailField): boolean => tried.value && f !== 'position' && detailText(f).trim() === ''

// ---- note ----
/** A note a kept report already has is always shown: it is sent with the visit. Settled as the form opens, not while typing. */
const noteless = props.flow !== 'report' && props.commentsOn && props.state.draft.note.trim() === ''
const NOTE_MAX = 500
const noteLeft = computed(() => NOTE_MAX - codePointLength(d.value.note))
const noteOver = computed(() => noteLeft.value < 0)

// ---- also visited ----
const visit = computed(() => props.flow !== 'report')
const editing = computed(() => props.flow === 'edit')
const offerVisited = computed(() => !visit.value && d.value.outcome === 'found' && !props.alreadyVisited)
/** The visit flow with nothing added beyond the find: its button is Skip. */
const skip = computed(() => props.flow === 'visit' && isEmptyBeyondOutcome(d.value))

/** The visit flow's second step begins here: its heading is read out, and the page is at its top (the button pressed is gone). */
const stepHead = ref<HTMLElement | null>(null)
onMounted(() => {
  if (!editing.value) stepHead.value?.focus({ preventScroll: true })
})

// ---- send ----
const hint = computed(() => sendHint(props.send))
const publicWarn = computed(() => showPublicWarning(d.value))
const needOutcome = computed(() => tried.value && d.value.outcome === null)
async function onSend(): Promise<void> {
  if (props.busy || noteOver.value) return
  tried.value = true
  if (d.value.outcome === null) {
    await nextTick()
    outcomeGroup.value?.focus()
    return
  }
  if (d.value.details.some((x) => x.field !== 'position' && x.text.trim() === '')) return
  emit('send')
}
const id = (s: string): string => `${uid}-${s}`
function isEmptyBeyondOutcome(x: ReportDraft): boolean {
  return isDraftEmpty({ ...x, outcome: null })
}
</script>

<template>
  <div class="log" data-testid="log-form" :data-place="state.place.id">
    <p v-if="!editing" class="name" data-testid="log-name">{{ name }}</p>
    <h3 v-if="editing" class="step" data-testid="log-edit-head">{{ t('visit.edit.info') }}</h3>
    <template v-else-if="visit">
      <h3 ref="stepHead" class="step" tabindex="-1" data-testid="log-visit-head">{{ t('visit.info.head') }}</h3>
      <p class="pitch" data-testid="log-visit-pitch">{{ t('visit.info.pitch') }}</p>
      <p v-if="photosGoing" class="small" data-testid="log-visit-photos-go">{{ t('visit.info.photos_go') }}</p>
    </template>

    <fieldset v-if="!visit" ref="outcomeGroup" class="group" data-testid="log-outcome" tabindex="-1" :aria-describedby="needOutcome ? id('req') : undefined">
      <legend class="head">{{ t('log.outcome.head') }}</legend>
      <label v-for="o in OUTCOMES" :key="o" class="row">
        <input type="radio" :name="id('outcome')" :value="o" :checked="d.outcome === o" :data-testid="`log-outcome-${o}`" @change="chooseOutcome(o)" />
        <span>{{ t(`log.outcome.${o}`) }}</span>
      </label>
      <p class="hint">{{ t('log.outcome.not_looked_hint') }}</p>
      <p v-if="needOutcome" :id="id('req')" class="warn" data-testid="log-outcome-required">{{ t('log.outcome.required') }}</p>
    </fieldset>
    <p v-if="cleared" class="warn" role="status" data-testid="log-cleared">{{ t('log.cleared') }}</p>

    <section v-if="!editing" class="group" data-testid="log-when">
      <h3 class="head">{{ t('log.when.head') }}</h3>
      <p class="line">
        <span data-testid="log-day">{{ dayText }}</span>
        <button v-if="!visit" type="button" class="link" data-testid="log-day-change" @click="changingDate = !changingDate">{{ t('log.when.change') }}</button>
      </p>
      <label v-if="changingDate" class="field">
        <span>{{ t('log.when.label') }}</span>
        <input type="date" data-testid="log-day-input" :value="state.day" :min="bounds.min" :max="bounds.max" @change="pickDay" />
      </label>
      <p class="line" data-testid="log-presence" role="status">{{ presenceText }}</p>
      <button v-if="offerCheck" type="button" class="btn" data-testid="log-check-position" @click="emit('check-position')">{{ t('log.pos.check') }}</button>
      <p v-if="isToday" class="small">{{ t('log.pos.note') }}</p>
      <template v-if="fixRow">
        <label v-if="fixRow.box" class="row" data-testid="log-fix-row">
          <input
            type="checkbox"
            :checked="sendFix"
            data-testid="log-fix-send"
            @change="emit('send-fix', ($event.target as HTMLInputElement).checked)"
          />
          <span>{{ t('log.fix.send') }}</span>
        </label>
        <p class="small" role="status" data-testid="log-fix-line">{{ fixRow.text }}</p>
      </template>
    </section>

    <template v-if="d.outcome !== null">
      <h3 v-if="!visit" class="head more">{{ t('log.more.head') }}</h3>

      <fieldset v-if="rows.has('condition')" class="group" data-testid="log-row-condition">
        <legend class="sub">{{ t('log.cond.head') }}</legend>
        <p class="hint">{{ art ? t('log.cond.hint_art') : t('log.cond.hint') }}</p>
        <label v-for="c in CONDITIONS" :key="c" class="row">
          <input type="radio" :name="id('cond')" :checked="d.condition === c" :data-testid="`log-cond-${c}`" @change="chooseCondition(c)" />
          <span><span class="label">{{ t(`log.cond.${c}`) }}</span> <span class="gloss" :data-testid="`log-gloss-${c}`">{{ gloss(c) }}</span></span>
        </label>
      </fieldset>

      <fieldset v-if="rows.has('needs')" class="group" data-testid="log-row-needs">
        <legend class="sub">{{ t('log.needs.head') }}</legend>
        <p class="hint">{{ t('log.needs.hint') }}</p>
        <label v-for="n in NEEDS" :key="n" class="row">
          <input type="checkbox" :checked="d.needs.includes(n)" :data-testid="`log-need-${n}`" @change="put(toggleNeed(d, n, ($event.target as HTMLInputElement).checked))" />
          <span>{{ t(`log.needs.${n}`) }}</span>
        </label>
        <p v-for="h in helps" :key="h" class="help" :data-testid="`log-help-${h.split('_').pop()}`">{{ t(h) }}</p>
      </fieldset>

      <fieldset v-if="rows.has('gone')" class="group" data-testid="log-row-gone">
        <legend class="sub">{{ t('log.gone.head') }}</legend>
        <label class="row">
          <input type="checkbox" :checked="d.gone" :disabled="gone !== 'enabled'" data-testid="log-gone" @change="put({ ...d, gone: ($event.target as HTMLInputElement).checked })" />
          <span>{{ t('log.gone.label') }}</span>
        </label>
        <p class="hint">{{ t('log.gone.hint') }}</p>
        <p v-if="gone === 'locked'" class="warn" data-testid="log-gone-locked">{{ t('log.gone.locked') }}</p>
        <p v-if="gone === 'waiting'" class="hint" data-testid="log-gone-waiting">{{ t('log.gone.waiting') }}</p>
      </fieldset>

      <fieldset v-if="rows.has('access')" class="group" data-testid="log-row-access">
        <legend class="sub">{{ t('log.access.head') }}</legend>
        <p class="hint">{{ t('log.access.hint') }}</p>
        <label v-for="a in ACCESS" :key="a" class="row">
          <input type="radio" :name="id('access')" :checked="a === 'same' ? d.access === undefined : d.access === a" :data-testid="`log-access-${a}`" @change="chooseAccess(a)" />
          <span>{{ t(`log.access.${a}`) }}</span>
        </label>
      </fieldset>

      <fieldset v-if="rows.has('position')" class="group" data-testid="log-row-position">
        <legend class="sub">{{ t('log.position.head') }}</legend>
        <label v-for="m in modes" :key="m" class="row">
          <input type="radio" :name="id('pos')" :checked="mode === m" :data-testid="`log-position-${m}`" @change="chooseMode(m)" />
          <span>{{ t(`log.position.${m}`) }}</span>
        </label>
        <div v-if="mode === 'fixed'" class="fix" data-testid="log-position-fix">
          <template v-if="d.position">
            <p class="line" data-testid="log-position-set">{{ setText }}</p>
            <p v-if="far" :class="far.warn ? 'warn' : 'hint'" data-testid="log-position-far">{{ far.text }}</p>
            <button type="button" class="link" data-testid="log-position-clear" @click="clearPosition">{{ t('log.position.clear') }}</button>
          </template>
          <div class="btns">
            <button type="button" class="btn" data-testid="log-position-mine" @click="emit('use-mine')">{{ mineLabel }}</button>
            <button type="button" class="btn" data-testid="log-position-pick" @click="emit('pick')">{{ t('log.position.pick') }}</button>
          </div>
          <p v-if="positionMessage" class="warn" role="status" data-testid="log-position-message">{{ positionMessage }}</p>
        </div>
      </fieldset>

      <fieldset v-if="rows.has('details')" class="group" data-testid="log-row-details">
        <legend class="sub">{{ t('log.details.head') }}</legend>
        <p class="hint">{{ t('log.details.hint') }}</p>
        <div v-for="f in FIELDS" :key="f" class="detail">
          <label class="row">
            <input
              type="checkbox"
              :checked="ticked(f)"
              :disabled="!ticked(f) && full"
              :data-testid="`log-detail-${f}`"
              @change="tickDetail(f, ($event.target as HTMLInputElement).checked)"
            />
            <span>{{ t(`log.details.${f}` as TextKey) }}</span>
          </label>
          <label v-if="ticked(f)" class="field">
            <span>{{ t('log.details.text', { field: t(`log.details.${f}` as TextKey) }) }}</span>
            <input
              type="text"
              :value="detailText(f)"
              :data-testid="`log-detail-text-${f}`"
              :aria-invalid="missingText(f) || detailLeft(f) < 0"
              @input="put(setDetailText(d, f, ($event.target as HTMLInputElement).value))"
            />
            <span v-if="missingText(f)" class="warn" :data-testid="`log-detail-need-${f}`">{{ t('log.details.need_text') }}</span>
            <span v-else-if="detailLeft(f) < 50" class="small" :class="{ over: detailLeft(f) < 0 }">{{ t('log.details.text_left', { n: detailLeft(f) }) }}</span>
          </label>
        </div>
        <p v-if="full" class="hint" data-testid="log-details-max">{{ t('log.details.max') }}</p>
      </fieldset>

      <section v-if="rows.has('note') && !noteless" class="group" data-testid="log-row-note">
        <h4 class="sub">{{ t('log.note.head') }}</h4>
        <label class="field">
          <span>{{ t('log.note.label') }}</span>
          <textarea
            rows="4"
            :value="d.note"
            :placeholder="t('log.note.placeholder')"
            data-testid="log-note"
            :aria-invalid="noteOver"
            @input="put({ ...d, note: ($event.target as HTMLTextAreaElement).value })"
          />
        </label>
        <p v-if="noteOver" class="over" data-testid="log-note-count">{{ t('log.note.over', { n: -noteLeft }) }}</p>
        <p v-else-if="noteLeft < 100" class="small" data-testid="log-note-count">{{ t('log.note.left', { n: noteLeft }) }}</p>
        <p class="hint">{{ t('log.note.warn') }}</p>
      </section>

      <!-- Photos (photos.md section 2 step 1), for every outcome; the layer fills it only while the server has photos on -->
      <slot name="photos" />

      <label v-if="offerVisited" class="row" data-testid="log-row-also-visited">
        <input type="checkbox" :checked="state.alsoVisited" data-testid="log-also-visited" @change="put(d, { alsoVisited: ($event.target as HTMLInputElement).checked })" />
        <span>{{ t('log.also_visited') }}</span>
      </label>
    </template>

    <div class="foot" :class="{ stay: editing }">
      <p v-if="publicWarn" class="small" data-testid="log-public-warn">{{ t('log.public_warn') }}</p>
      <p v-if="hint.hint" class="small" data-testid="log-hint">{{ t(hint.hint) }}</p>
      <p v-if="error" class="warn" role="alert" data-testid="log-error">{{ error }}</p>
      <button v-if="skip" type="button" class="secondary" data-testid="log-skip" :disabled="busy" @click="emit('send')">
        {{ busy ? t('log.sending') : t('visit.skip') }}
      </button>
      <button
        v-else
        type="button"
        class="primary"
        data-testid="log-send"
        :disabled="busy || noteOver"
        :aria-disabled="d.outcome === null"
        @click="onSend"
      >
        {{ busy ? t('log.sending') : editing ? t('visit.edit.save') : t(hint.button) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.log { display: flex; flex-direction: column; gap: var(--s-3); }
.name { margin: 0; font-family: var(--serif); font-size: var(--fs-body); }
.group { border: 0; margin: 0 0 var(--s-3); padding: 0; }
.group:focus { outline: 2px solid var(--edge); outline-offset: 2px; }
.head, .sub {
  margin: var(--s-3) 0; padding: 0; text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label);
  color: var(--muted); font-weight: 600;
}
.sub { text-transform: none; letter-spacing: 0; font-size: var(--fs-body); color: var(--ink); }
.more { margin-top: var(--s-5); }
.row { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); }
.row input { width: 22px; height: 22px; flex: none; }
.gloss, .hint, .small { color: var(--muted); font-size: var(--fs-small); }
.hint, .small, .help, .warn, .line, .over { margin: var(--s-1) 0; }
.help { font-size: var(--fs-small); }
.warn, .over { color: var(--limited-text); font-size: var(--fs-small); }
.small.over { color: var(--limited-text); }
.field { display: flex; flex-direction: column; gap: var(--s-1); margin: var(--s-2) 0; }
.field input, .field textarea {
  font: inherit; padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
}
.link { border: 0; background: transparent; color: inherit; text-decoration: underline; min-height: var(--target); padding: 0 var(--s-3); font: inherit; }
.btns { display: flex; flex-wrap: wrap; gap: var(--s-3); }
/* The corrected position's buttons belong to the choice above them: a space under its words, and in line with them
   (the radio's width and the row's gap), as found missing in the release check of 0.7.2. */
.fix { margin: var(--s-2) 0 var(--s-2); padding-left: calc(22px + var(--s-3)); }
.btn {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit;
}
.foot { margin-top: var(--s-5); padding-top: var(--s-3); border-top: 1px solid var(--rule); }
/* On a page this long Save is always in sight. */
.foot.stay { position: sticky; bottom: 0; padding-bottom: var(--s-3); background: var(--panel); }
.primary {
  width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--ink); color: var(--panel); font: inherit;
  font-weight: 600;
}
.primary[aria-disabled='true'], .primary:disabled { opacity: 0.55; }
.secondary {
  width: 100%; min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit;
}
.step { margin: var(--s-3) 0 0; font-family: var(--serif); font-size: var(--fs-page-title); font-weight: 600; outline: none; }
.pitch { margin: 0; color: var(--ink); }
</style>
