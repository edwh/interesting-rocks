<script setup lang="ts">
// The choices of Nearby alerts (ux.md S-16): which places buzz, how near, how it tells you, quiet hours, quiet when driving, the
// lock screen, pictures, when to stop by itself, forgetting, and the routes to the phone's own settings. Every control
// raises `change` with the part of AlertSettings it changes, and the page writes it to the plugin at once. Hints that
// name a distance follow the Units setting. Nothing here decides anything.
// text-keys: alerts.near. alerts.near_hint. alerts.how. alerts.auto_stop_ alerts.vehicle_hint_
import { computed, useId } from 'vue'
import { t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'
import type { AlertSettings, BuzzStyle, ChannelKey, Nearness } from '@rocks/core/ports'
import SegmentedControl from '~/components/settings/SegmentedControl.vue'
import SettingRow from '~/components/settings/SettingRow.vue'
import SwitchRow from '~/components/settings/SwitchRow.vue'
import { minuteToTime, nearHintKey, timeToMinute } from '~/lib/alerts/settings'

const props = defineProps<{
  settings: AlertSettings
  units: 'mi' | 'km'
  /** Layers that buzz, and layers in the places. */
  layerSummary: { on: number; total: number }
  /** The channel the phone has silenced or blocked for the chosen style, or null. */
  silenced: ChannelKey | null
  /** The phone has notification settings to open; a browser does not. */
  phone: boolean
  /** "Forget" was done: the confirmation line shows. */
  forgot?: boolean
}>()
const emit = defineEmits<{
  change: [patch: Partial<AlertSettings>]
  layers: []
  forget: []
  system: []
  'fix-channel': [channel: ChannelKey]
  help: []
}>()

const nearOptions = computed(() => (['close', 'normal', 'wide'] as Nearness[]).map((n) => ({ value: n, label: t(`alerts.near.${n}` as TextKey) })))
const nearHint = computed(() => t(nearHintKey(props.settings.nearness, props.units)))
const styles = computed(() =>
  (['vibrate', 'sound', 'quiet'] as BuzzStyle[]).map((s) => {
    const k = s === 'vibrate' ? 'buzz' : s
    return { value: s, label: t(`alerts.how.${k}` as TextKey), hint: t(`alerts.how.${k}_hint` as TextKey) }
  }),
)
const stops = computed(() => ([0, 3, 8, 24] as const).map((h) => ({ value: h, label: t(`alerts.auto_stop_${h}` as TextKey) })))
const styleName = `style-${useId()}`

function setTime(which: 'startMin' | 'endMin', text: string): void {
  const m = timeToMinute(text)
  if (m !== null) emit('change', { quietHours: { ...props.settings.quietHours, [which]: m } })
}
</script>

<template>
  <div class="alert-form" data-testid="alerts-form">
    <h2 class="form-head">{{ t('alerts.what.head') }}</h2>
    <SettingRow
      :label="t('alerts.what.layers')"
      :summary="t('alerts.what.layers_sum', { on: layerSummary.on, total: layerSummary.total })"
      testid="alerts-layers-row"
      @open="emit('layers')"
    />
    <SwitchRow
      :label="t('alerts.what.highlights')"
      :hint="t('alerts.what.highlights_hint')"
      :on="settings.highlightsOnly"
      testid="alerts-highlights"
      @toggle="(on) => emit('change', { highlightsOnly: on })"
    />
    <SwitchRow
      :label="t('alerts.what.unvisited')"
      :on="settings.onlyUnvisited"
      testid="alerts-unvisited"
      @toggle="(on) => emit('change', { onlyUnvisited: on })"
    />
    <p class="form-hint" data-testid="alerts-wanted-note">{{ t('alerts.what.wanted') }}</p>
    <SegmentedControl
      :legend="t('alerts.what.near')"
      :options="nearOptions"
      :model-value="settings.nearness"
      testid="alerts-nearness"
      @update:model-value="(v) => emit('change', { nearness: v })"
    />
    <p class="form-hint" data-testid="alerts-near-hint">{{ nearHint }}</p>
    <p class="form-hint">{{ t('alerts.near_note') }}</p>

    <h2 class="form-head">{{ t('alerts.how.head') }}</h2>
    <fieldset class="style" data-testid="alerts-style">
      <legend class="sr-only">{{ t('alerts.how.head') }}</legend>
      <label v-for="s in styles" :key="s.value" class="style-option">
        <input type="radio" :name="styleName" :value="s.value" :checked="settings.buzz === s.value" :data-testid="`alerts-style-${s.value}`" @change="emit('change', { buzz: s.value })" />
        <span class="style-dot" aria-hidden="true"></span>
        <span class="style-text">
          <span class="style-label">{{ s.label }}</span>
          <span class="style-hint">{{ s.hint }}</span>
        </span>
      </label>
    </fieldset>
    <div v-if="silenced" class="silenced" role="status" data-testid="alerts-silenced">
      <p class="form-hint">{{ t('alerts.silenced') }}</p>
      <button type="button" class="link" data-testid="alerts-fix-channel" @click="emit('fix-channel', silenced)">{{ t('alerts.fix_channel') }}</button>
    </div>

    <SwitchRow
      :label="t('alerts.quiet_hours')"
      :hint="t('alerts.quiet_hours_hint')"
      :on="settings.quietHours.enabled"
      testid="alerts-quiet"
      @toggle="(on) => emit('change', { quietHours: { ...settings.quietHours, enabled: on } })"
    />
    <div v-if="settings.quietHours.enabled" class="times" data-testid="alerts-quiet-times">
      <label class="time">
        <span>{{ t('alerts.quiet_from') }}</span>
        <input type="time" step="60" :value="minuteToTime(settings.quietHours.startMin)" data-testid="alerts-quiet-from" @change="(e) => setTime('startMin', (e.target as HTMLInputElement).value)" />
      </label>
      <label class="time">
        <span>{{ t('alerts.quiet_to') }}</span>
        <input type="time" step="60" :value="minuteToTime(settings.quietHours.endMin)" data-testid="alerts-quiet-to" @change="(e) => setTime('endMin', (e.target as HTMLInputElement).value)" />
      </label>
    </div>
    <!-- "Quiet when I am driving" is the stored includeVehicles shown inverted (trips.md 6.1): the setting keeps its name,
         meaning and default, so nobody's choice changed when the words did. -->
    <SwitchRow
      :label="t('alerts.vehicle')"
      :hint="t(units === 'mi' ? 'alerts.vehicle_hint_mi' : 'alerts.vehicle_hint_km')"
      :on="!settings.includeVehicles"
      testid="alerts-vehicle"
      @toggle="(on) => emit('change', { includeVehicles: !on })"
    />
    <SwitchRow
      :label="t('alerts.lock_names')"
      :hint="t('alerts.lock_names_hint')"
      :on="settings.showNamesOnLockScreen"
      testid="alerts-lock-names"
      @toggle="(on) => emit('change', { showNamesOnLockScreen: on })"
    />
    <SwitchRow
      :label="t('alerts.pictures')"
      :hint="t('alerts.pictures_hint')"
      :on="settings.pictures"
      testid="alerts-pictures"
      @toggle="(on) => emit('change', { pictures: on })"
    />
    <label class="stop">
      <span>{{ t('alerts.auto_stop') }}</span>
      <select :value="settings.autoStopHours" data-testid="alerts-auto-stop" @change="(e) => emit('change', { autoStopHours: Number((e.target as HTMLSelectElement).value) as AlertSettings['autoStopHours'] })">
        <option v-for="o in stops" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </label>

    <button type="button" class="forget" data-testid="alerts-forget" @click="emit('forget')">{{ t('alerts.reset') }}</button>
    <p class="form-hint">{{ t('alerts.reset_hint') }}</p>
    <p v-if="forgot" class="form-hint" role="status" data-testid="alerts-forgot">{{ t('alerts.reset_done') }}</p>

    <nav class="routes">
      <SettingRow v-if="phone" :label="t('alerts.system')" testid="alerts-system-row" @open="emit('system')" />
      <p v-if="phone" class="form-hint">{{ t('alerts.system_hint') }}</p>
      <SettingRow :label="t('alerts.help')" testid="alerts-help-row" @open="emit('help')" />
    </nav>
  </div>
</template>

<style scoped>
.form-head {
  margin: var(--s-5) 0 var(--s-2); font-size: var(--fs-label); line-height: var(--lh-label); letter-spacing: var(--ls-label);
  text-transform: uppercase; color: var(--muted); font-weight: 500;
}
.form-hint { margin: 0 0 var(--s-3); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.style { border: 0; margin: 0 0 var(--s-3); padding: 0; min-width: 0; }
/* The radio covers the whole row (a 48 px target); the dot is drawn beside the words. */
.style-option { position: relative; display: flex; gap: var(--s-3); align-items: flex-start; min-height: var(--target); padding: var(--s-2) 0; }
.style-option input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.style-dot { flex: none; position: relative; width: 20px; height: 20px; margin-top: var(--s-1); border: 2px solid var(--ink); border-radius: 50%; }
.style-option input:checked + .style-dot::after { content: ''; position: absolute; inset: 3px; border-radius: 50%; background: var(--ink); }
.style-option input:focus-visible + .style-dot { outline: var(--focus-ring) solid var(--sand); outline-offset: 2px; }
.style-text { display: flex; flex-direction: column; }
.style-label { font-size: var(--fs-body); }
.style-hint { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.silenced { margin-bottom: var(--s-3); }
.link { min-height: var(--target); border: 0; background: transparent; color: var(--sand); text-decoration: underline; font: inherit; padding: 0; }
.times { display: flex; gap: var(--s-5); margin: 0 0 var(--s-4); }
.time { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-label); color: var(--muted); }
.time input, .stop select {
  min-height: var(--target); padding: 0 var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit; font-size: var(--fs-input);
}
.stop { display: flex; flex-direction: column; gap: var(--s-1); margin: var(--s-4) 0; font-size: var(--fs-body); }
.forget { min-height: var(--target); margin-top: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: transparent; color: var(--ink); font: inherit; padding: 0 var(--s-5); }
.routes { margin-top: var(--s-5); border-top: 1px solid var(--rule); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
