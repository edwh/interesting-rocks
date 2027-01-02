<script setup lang="ts">
// The card at the top of Nearby alerts (ux.md S-16 "The setup states"): what the state says and what its one button
// does. The disclosure has its own screen (DisclosureScreen), so the card does not draw `needs_disclosure`. Choosing a
// mode runs the set-up by itself (decision I-28, lib/alerts/chain.ts); the card shows the step it is on, and after a
// refusal says in one sentence what is missing, its one button asking again or opening the phone's settings.
import { computed } from 'vue'
import { t } from '@rocks/core/text'
import type { AlertStatus } from '@rocks/core/ports'
import { PRIMARY_ACTION, isRefusedForGood } from '~/lib/alerts/setup'
import type { SetupAction, SetupResult } from '~/lib/alerts/setup'
import { actionLabel, isKill, nearestLine, sinceLine, startProblemLine, stateLine, userStopped, warningLine, watchingLine } from '~/lib/alerts/words'
import type { StartProblem } from '~/lib/alerts/controller'

const props = defineProps<{
  setup: SetupResult
  status: AlertStatus | null
  units: 'mi' | 'km'
  /** The phone's offset from UTC in minutes, for "Since 10:12". */
  offsetMin: number
  busy: 'requesting' | 'starting' | 'stopping' | null
  startProblem: StartProblem | null
  /** The engine is quiet for speed now (trips.md 6.2): exploring's status, or the while-open session. */
  quietForSpeed?: boolean
  /** An iPhone: the button before the phone's location question says Continue, never "Allow" (I-100). */
  iphone?: boolean
}>()
const emit = defineEmits<{ action: [action: SetupAction]; help: [] }>()

const state = computed(() => props.setup.state)
const action = computed<SetupAction>(() => PRIMARY_ACTION[state.value])
/**
 * A question the person has said no to once (the phone would ask again): one sentence of what is missing and "Ask
 * again" (decision I-28). Before any answer the state has its explainer and its allow button.
 */
const refusedOnce = computed(() => props.setup.rationale && (state.value === 'needs_notifications' || state.value === 'needs_location'))
const label = computed(() => (refusedOnce.value ? t('alerts.ask_again') : props.iphone && action.value === 'request_location' ? t('alerts.disclosure.continue') : actionLabel(action.value)))
const starting = computed(() => state.value === 'running' && props.status?.state === 'starting')

/** The headline of a state with an explanation of its own (the two permission explainers). */
const explainer = computed(() => {
  if (refusedOnce.value) return null
  if (state.value === 'needs_notifications') return { title: t('alerts.notify.title'), body: t('alerts.notify.body') }
  if (state.value === 'needs_location') return { title: t('loc.explain_title'), body: t('loc.explain_body') }
  return null
})
const line = computed(() => {
  if (refusedOnce.value) return t(state.value === 'needs_notifications' ? 'alerts.status.notifications_once' : 'alerts.status.location_once')
  return stateLine(state.value, props.status)
})
const watching = computed(() => watchingLine(props.status, props.units))
const nearest = computed(() => nearestLine(props.status, props.units))
const since = computed(() => sinceLine(props.status?.startedAtMs ?? null, props.offsetMin))
const warnings = computed(() => (state.value === 'running' ? (props.status?.warnings ?? []) : []))
const showHelp = computed(() => state.value === 'paused' && isKill(props.status?.pausedReason ?? null) && !userStopped(props.status))
</script>

<template>
  <section class="setup" :class="`setup-${state}`" :data-state="state" data-testid="alerts-card" aria-live="polite">
    <template v-if="explainer">
      <h2 class="setup-title" data-testid="alerts-explainer-title">{{ explainer.title }}</h2>
      <p class="setup-line" data-testid="alerts-explainer-body">{{ explainer.body }}</p>
    </template>
    <template v-else-if="state === 'running'">
      <h2 class="setup-title" data-testid="alerts-running">{{ starting ? t('alerts.status.starting') : t('alerts.status.running') }}</h2>
      <p v-if="watching" class="setup-line" data-testid="alerts-watching">{{ watching }}</p>
      <p v-if="nearest" class="setup-line" data-testid="alerts-nearest">{{ nearest }}</p>
      <p v-if="quietForSpeed" class="setup-line" data-testid="alerts-driving">{{ t('alerts.status_driving') }}</p>
      <p v-if="since" class="setup-line setup-since" data-testid="alerts-since">{{ since }}</p>
      <ul v-if="warnings.length > 0" class="setup-warnings" data-testid="alerts-warnings">
        <li v-for="w in warnings" :key="w" :data-warning="w">{{ warningLine(w) }}</li>
      </ul>
    </template>
    <p v-else-if="line" class="setup-line" :data-refused="isRefusedForGood(state) || undefined" data-testid="alerts-line">{{ line }}</p>
    <!-- The while-open mode has no running card of its own: its line, then why nothing buzzes after a drive. -->
    <p v-if="state === 'open' && quietForSpeed" class="setup-line" data-testid="alerts-driving">{{ t('alerts.status_driving') }}</p>
    <p v-if="startProblem" class="setup-problem" role="alert" data-testid="alerts-problem">{{ startProblemLine(startProblem) }}</p>
    <button v-if="label" type="button" class="setup-action" :disabled="busy !== null" data-testid="alerts-primary" :data-action="action" @click="emit('action', action)">
      {{ label }}
    </button>
    <button v-if="showHelp" type="button" class="setup-help" data-testid="alerts-help-link" @click="emit('help')">{{ t('alerts.help') }}</button>
  </section>
</template>

<style scoped>
.setup { margin: 0 0 var(--s-5); padding: var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-card, var(--r-ctl)); background: var(--panel); }
.setup-title { margin: 0 0 var(--s-2); font-family: var(--serif); font-size: var(--fs-progress); line-height: var(--lh-progress); }
.setup-line { margin: 0 0 var(--s-3); font-size: var(--fs-body); line-height: var(--lh-body); }
.setup-since { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.setup-warnings { margin: 0 0 var(--s-3); padding-left: var(--s-5); color: var(--ink); font-size: var(--fs-small); line-height: var(--lh-small); }
.setup-problem { margin: 0 0 var(--s-3); color: var(--ink); font-weight: 600; }
.setup-action {
  display: block; width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl);
  background: var(--open); color: var(--on-open); font: inherit; font-weight: 600;
}
.setup-action:disabled { opacity: 0.6; }
.setup-help { display: block; width: 100%; margin-top: var(--s-3); min-height: var(--target); border: 0; background: transparent; color: var(--sand); text-decoration: underline; font: inherit; }
</style>
