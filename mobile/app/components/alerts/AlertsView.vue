<script setup lang="ts">
// Nearby alerts (ux.md S-16): what is running and why it is not, the mode, and the choices. A view: everything it shows
// comes in as props and everything the person does goes out as an event; AlertsPage reads the store and does the work.
// Exactly one mode radio. The disclosure is its own screen over this one, shown whenever the set-up state says so.
// text-keys: alerts.mode.
import { useId } from 'vue'
import { t } from '@rocks/core/text'
import type { AlertMode, AlertSettings, AlertStatus, ChannelKey } from '@rocks/core/ports'
import type { SetupAction, SetupResult } from '~/lib/alerts/setup'
import type { StartProblem } from '~/lib/alerts/controller'
import AlertSettingsForm from './AlertSettingsForm.vue'
import DisclosureScreen from './DisclosureScreen.vue'
import SetupCard from './SetupCard.vue'

defineProps<{
  mode: AlertMode
  setup: SetupResult
  status: AlertStatus | null
  settings: AlertSettings
  units: 'mi' | 'km'
  offsetMin: number
  busy: 'requesting' | 'starting' | 'stopping' | null
  startProblem: StartProblem | null
  layerSummary: { on: number; total: number }
  /** The phone's exploring mode exists here (the plugin said so). */
  exploringAvailable: boolean
  /** This is the phone app (notification settings exist). */
  phone: boolean
  forgot: boolean
  /** An iPhone: exploring comes in a later version, and the screen says so (decision I-22). */
  iphone?: boolean
  /** The phone's location question follows the explanation on an iPhone: the explanation has Continue alone (I-100). */
  continueOnly?: boolean
  /** The engine is quiet for speed now (trips.md 6.2): the card says so. */
  quietForSpeed?: boolean
}>()
const emit = defineEmits<{
  mode: [mode: AlertMode]
  action: [action: SetupAction]
  'disclosure-continue': []
  'disclosure-cancel': []
  change: [patch: Partial<AlertSettings>]
  layers: []
  forget: []
  system: []
  'fix-channel': [channel: ChannelKey]
  help: []
}>()

const name = `mode-${useId()}`
const options = [
  { value: 'off', label: 'alerts.mode.off', hint: 'alerts.mode.off_hint' },
  { value: 'whileOpen', label: 'alerts.mode.open', hint: 'alerts.mode.open_hint' },
  { value: 'exploring', label: 'alerts.mode.exploring', hint: 'alerts.mode.exploring_hint' },
] as const
</script>

<template>
  <div class="alerts" data-testid="alerts">
    <div class="alerts-content" :inert="setup.state === 'needs_disclosure'">
    <SetupCard
      :setup="setup" :status="status" :units="units" :offset-min="offsetMin" :busy="busy" :start-problem="startProblem" :quiet-for-speed="quietForSpeed" :iphone="iphone"
      @action="(a) => emit('action', a)" @help="emit('help')"
    />

    <fieldset class="modes" data-testid="alerts-mode">
      <legend class="modes-head">{{ t('alerts.mode.head') }}</legend>
      <label v-for="o in options" :key="o.value" class="mode" :class="{ 'mode-off': o.value === 'exploring' && !exploringAvailable }">
        <input
          type="radio" :name="name" :value="o.value" :checked="mode === o.value" :disabled="o.value === 'exploring' && !exploringAvailable"
          :data-testid="`alerts-mode-${o.value}`" @change="emit('mode', o.value)"
        />
        <span class="mode-dot" aria-hidden="true"></span>
        <span class="mode-text">
          <span class="mode-label">{{ t(o.label) }}</span>
          <span class="mode-hint">{{ o.value === 'exploring' && !exploringAvailable ? t(iphone ? 'alerts.mode.unavailable_ios' : 'alerts.mode.unavailable') : t(o.hint) }}</span>
        </span>
      </label>
    </fieldset>
    <!-- An exploring alert is a notification, and a phone on silent or do not disturb does not vibrate for one. -->
    <p v-if="mode === 'exploring'" class="silent-note" data-testid="alerts-silent-note">{{ t('alerts.mode.silent_note') }}</p>

    <AlertSettingsForm
      :settings="settings" :units="units" :layer-summary="layerSummary" :silenced="setup.silencedChannel" :phone="phone" :forgot="forgot"
      @change="(p) => emit('change', p)" @layers="emit('layers')" @forget="emit('forget')" @system="emit('system')"
      @fix-channel="(c) => emit('fix-channel', c)" @help="emit('help')"
    />
    </div>

    <DisclosureScreen
      v-if="setup.state === 'needs_disclosure'" :variant="setup.disclosure" :continue-only="continueOnly"
      @continue="emit('disclosure-continue')" @cancel="emit('disclosure-cancel')"
    />
  </div>
</template>

<style scoped>
.modes { border: 0; margin: 0 0 var(--s-4); padding: 0; min-width: 0; }
.modes-head {
  padding: 0; margin-bottom: var(--s-2); font-size: var(--fs-label); line-height: var(--lh-label); letter-spacing: var(--ls-label);
  text-transform: uppercase; color: var(--muted); font-weight: 500;
}
/* The radio itself covers the whole row (a 48 px target, as the segmented controls do); the dot is drawn beside the words. */
.mode { position: relative; display: flex; gap: var(--s-3); align-items: flex-start; min-height: var(--target); padding: var(--s-2) 0; }
.mode input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.mode-dot { flex: none; position: relative; width: 20px; height: 20px; margin-top: var(--s-1); border: 2px solid var(--ink); border-radius: 50%; }
.mode input:checked + .mode-dot::after { content: ''; position: absolute; inset: 3px; border-radius: 50%; background: var(--ink); }
.mode input:focus-visible + .mode-dot { outline: var(--focus-ring) solid var(--sand); outline-offset: 2px; }
.mode input:disabled + .mode-dot { border-color: var(--muted); }
.mode-text { display: flex; flex-direction: column; }
.mode-label { font-size: var(--fs-body); }
.mode-hint { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.silent-note { margin: 0 0 var(--s-4); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.mode-off .mode-label { color: var(--muted); }
</style>
