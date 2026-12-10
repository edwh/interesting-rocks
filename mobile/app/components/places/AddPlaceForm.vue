<script setup lang="ts">
// The form of Add a place (ux.md S-26, new-places.md section 2 step 5), drawn from props: where it is with Change; the places
// already on the map nearby, each with "This is the one" (or "You added this" for one of the person's own); which layer, from
// the open layers and "I am not sure", with the closed line; the name and the note with their checks; the day seen; the tick
// for the phone's position only for a place put by hand; the line on copying, the tick "Mark it visited" and Send. It never
// writes: every edit is emitted as the whole next state, and Send only when the checks pass. AddPlaceLayer does the rest.
import { computed, nextTick, ref, useId } from 'vue'
import { fmtDate } from '@rocks/core/format'
import type { ProposalPos } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import MiniPin from '~/components/list/MiniPin.vue'
import { hasProblem, noteLeft, proposeProblems, seenBounds, type LayerChoice, type NearbyRow, type ProposeState } from '~/lib/places/form'

const props = withDefaults(
  defineProps<{
    pos: ProposalPos
    state: ProposeState
    today: string
    layers: readonly LayerChoice[]
    /** null while it is being read. */
    nearby: readonly NearbyRow[] | null
    /** propose.near_none in the person's units. */
    nearbyNone: string
    /** The line under the tick (fix_hint or fix_none); null for a place from the phone's position (no tick then). */
    fixLine: string | null
    sendFix: boolean
    busy?: boolean
    error?: string | null
  }>(),
  { busy: false, error: null },
)
const emit = defineEmits<{
  change: [state: ProposeState]
  send: []
  where: []
  same: [id: string]
  'send-fix': [on: boolean]
}>()

const uid = useId()
const id = (s: string): string => `${uid}-${s}`
const put = (o: Partial<ProposeState>): void => emit('change', { ...props.state, ...o })

const where = computed(() => (props.pos.method === 'gps' ? t('propose.where_gps', { n: props.pos.accuracyM ?? 0 }) : t('propose.where_map')))

const tried = ref(false)
const problems = computed(() => proposeProblems(props.state))
const left = computed(() => noteLeft(props.state.note))

const bounds = computed(() => seenBounds(props.today))
const changingDay = ref(false)
const dayText = computed(() => {
  const long = fmtDate(props.state.day, 'long')
  return props.state.day === props.today ? t('log.when.today', { date: long }) : t('log.when.on', { date: long })
})
function pickDay(e: Event): void {
  const v = (e.target as HTMLInputElement).value
  if (v === '' || v > bounds.value.max || v < bounds.value.min) return
  put({ day: v })
}

const layerGroup = ref<HTMLElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)
const noteInput = ref<HTMLTextAreaElement | null>(null)
async function send(): Promise<void> {
  if (props.busy) return
  tried.value = true
  const p = problems.value
  if (hasProblem(p)) {
    await nextTick()
    if (p.layer !== null) layerGroup.value?.focus()
    else if (p.name !== null) nameInput.value?.focus()
    else noteInput.value?.focus()
    return
  }
  emit('send')
}
</script>

<template>
  <div class="form" data-testid="propose-form" :data-method="pos.method">
    <section class="group" data-testid="propose-where">
      <h3 class="head">{{ t('propose.where_head') }}</h3>
      <p class="line">
        <span data-testid="propose-where-line">{{ where }}</span>
        <button type="button" class="link" data-testid="propose-where-change" @click="emit('where')">{{ t('propose.where_change') }}</button>
      </p>
    </section>

    <section class="group" data-testid="propose-near">
      <h3 class="head">{{ t('propose.near_head') }}</h3>
      <p v-if="nearby === null" class="small">{{ t('common.loading') }}</p>
      <p v-else-if="nearby.length === 0" class="small" data-testid="propose-near-none">{{ nearbyNone }}</p>
      <template v-else>
        <p class="hint">{{ t('propose.near_hint') }}</p>
        <ul class="near">
          <li v-for="r in nearby" :key="r.id" class="near-row" :data-testid="`propose-near-${r.id}`">
            <MiniPin :icon="r.look.icon" :colour="r.look.colour" :ink="r.look.ink" :square="r.own" />
            <span class="near-text">{{ r.text }}</span>
            <button type="button" class="btn small-btn" :data-testid="`propose-same-${r.id}`" @click="emit('same', r.id)">
              {{ r.own ? t('propose.near_mine') : t('propose.near_same') }}
            </button>
          </li>
        </ul>
      </template>
    </section>

    <fieldset ref="layerGroup" class="group" data-testid="propose-layer" tabindex="-1" :aria-describedby="tried && problems.layer ? id('layer-need') : undefined">
      <legend class="head">{{ t('propose.layer_head') }}</legend>
      <p class="hint">{{ t('propose.layer_hint') }}</p>
      <label v-for="l in layers" :key="l.key" class="row layer-row">
        <input type="radio" :name="id('layer')" :checked="state.layer === l.key" :data-testid="`propose-layer-${l.key}`" @change="put({ layer: l.key })" />
        <MiniPin :icon="l.look.icon" :colour="l.look.colour" :ink="l.look.ink" :size="20" />
        <span class="layer-text">
          <span class="layer-name">{{ l.name }}</span>
          <span v-if="l.description" class="small">{{ l.description }}</span>
        </span>
      </label>
      <label class="row layer-row">
        <input type="radio" :name="id('layer')" :checked="state.layer === null" data-testid="propose-layer-unsure" @change="put({ layer: null })" />
        <MiniPin icon="ask" colour="var(--muted)" ink="#ffffff" :size="20" />
        <span class="layer-name">{{ t('propose.layer_unsure') }}</span>
      </label>
      <p class="hint" data-testid="propose-layer-closed">{{ t('propose.layer_closed') }}</p>
      <p v-if="tried && problems.layer" :id="id('layer-need')" class="warn" data-testid="propose-layer-need">{{ problems.layer }}</p>
    </fieldset>

    <label class="field">
      <span class="label">{{ t('propose.name_label') }}</span>
      <input
        ref="nameInput"
        type="text"
        maxlength="200"
        :value="state.name"
        data-testid="propose-name"
        :aria-invalid="tried && problems.name !== null"
        :aria-describedby="id('name-hint')"
        @input="put({ name: ($event.target as HTMLInputElement).value })"
      />
      <span :id="id('name-hint')" class="small">{{ t('propose.name_hint') }}</span>
      <span v-if="tried && problems.name" class="warn" role="alert" data-testid="propose-name-bad">{{ problems.name }}</span>
    </label>

    <label class="field">
      <span class="label">{{ t('propose.note_label') }}</span>
      <textarea
        ref="noteInput"
        rows="4"
        :value="state.note"
        :placeholder="t('propose.note_placeholder')"
        data-testid="propose-note"
        :aria-invalid="tried && problems.note !== null"
        @input="put({ note: ($event.target as HTMLTextAreaElement).value })"
      />
      <span v-if="left < 0" class="warn" data-testid="propose-note-count">{{ t('log.note.over', { n: -left }) }}</span>
      <span v-else-if="left < 100" class="small" data-testid="propose-note-count">{{ t('propose.note_left', { n: left }) }}</span>
      <span v-if="tried && problems.note && left >= 0" class="warn" role="alert" data-testid="propose-note-bad">{{ problems.note }}</span>
      <span class="small">{{ t('propose.note_warn') }}</span>
    </label>

    <section class="group" data-testid="propose-day">
      <h3 class="sub">{{ t('propose.day_label') }}</h3>
      <p class="line">
        <span data-testid="propose-day-text">{{ dayText }}</span>
        <button type="button" class="link" data-testid="propose-day-change" @click="changingDay = !changingDay">{{ t('log.when.change') }}</button>
      </p>
      <input v-if="changingDay" type="date" class="date" :aria-label="t('propose.day_label')" data-testid="propose-day-input" :value="state.day" :min="bounds.min" :max="bounds.max" @change="pickDay" />
    </section>

    <template v-if="fixLine !== null">
      <label class="row" data-testid="propose-fix-row">
        <input type="checkbox" :checked="sendFix" data-testid="propose-fix-send" @change="emit('send-fix', ($event.target as HTMLInputElement).checked)" />
        <span>{{ t('propose.fix_send') }}</span>
      </label>
      <p class="small" role="status" data-testid="propose-fix-line">{{ fixLine }}</p>
    </template>

    <div class="foot">
      <p class="small" data-testid="propose-own-line">{{ t('propose.own_line') }}</p>
      <label class="row">
        <input type="checkbox" :checked="state.alsoVisited" data-testid="propose-also-visited" @change="put({ alsoVisited: ($event.target as HTMLInputElement).checked })" />
        <span>{{ t('propose.also_visited') }}</span>
      </label>
      <p v-if="error" class="warn" role="alert" data-testid="propose-error">{{ error }}</p>
      <button type="button" class="primary" data-testid="propose-send" :disabled="busy" @click="send">{{ t('propose.send') }}</button>
    </div>
  </div>
</template>

<style scoped>
.form { display: flex; flex-direction: column; gap: var(--s-3); }
.group { border: 0; margin: 0 0 var(--s-2); padding: 0; }
.group:focus { outline: 2px solid var(--edge); outline-offset: 2px; }
.head, .sub {
  margin: var(--s-3) 0; padding: 0; text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label);
  color: var(--muted); font-weight: 600;
}
.sub { text-transform: none; letter-spacing: 0; font-size: var(--fs-body); color: var(--ink); margin-bottom: 0; }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--s-2); margin: var(--s-1) 0; }
.row { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); }
/* margin 0: a radio button's own margin in the browser (3px above, none below) set it lower than the pin beside it. */
.row input { width: 22px; height: 22px; flex: none; margin: 0; }
.layer-row { padding: var(--s-1) 0; }
.layer-text { display: flex; flex-direction: column; min-width: 0; }
/* the line under the name carries no space of its own, so the button and the pin sit at the middle of the words */
.layer-text .small { margin: 0; }
.layer-name { font-weight: 500; }
.hint, .small { color: var(--muted); font-size: var(--fs-small); margin: var(--s-1) 0; }
.warn { color: var(--limited-text); font-size: var(--fs-small); margin: var(--s-1) 0; }
.near { list-style: none; margin: 0; padding: 0; }
.near-row { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) 0; border-bottom: 1px solid var(--rule); }
.near-text { flex: 1; min-width: 0; font-size: var(--fs-small); overflow-wrap: anywhere; }
.field { display: flex; flex-direction: column; gap: var(--s-1); margin: var(--s-2) 0; }
.label { font-weight: 600; }
.field input, .field textarea, .date {
  font: inherit; padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
}
.link { border: 0; background: transparent; color: inherit; text-decoration: underline; min-height: var(--target); padding: 0 var(--s-2); font: inherit; }
.btn {
  min-height: var(--target); padding: 0 var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit; flex: none;
}
.small-btn { font-size: var(--fs-small); }
.foot { margin-top: var(--s-3); padding-top: var(--s-3); border-top: 1px solid var(--rule); }
.primary {
  width: 100%; min-height: var(--target); margin-top: var(--s-3); border: 0; border-radius: var(--r-ctl); background: var(--ink); color: var(--panel);
  font: inherit; font-weight: 600;
}
.primary:disabled { opacity: 0.55; }
</style>
