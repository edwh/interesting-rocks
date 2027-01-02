<script setup lang="ts">
// Nearby alerts, the container (ux.md S-16): reads the alerts store and turns the person's taps into its calls. The
// permissions are asked only after the disclosure has been agreed to, and only as the result of a tap here (or of the
// step before it finishing, lib/alerts/chain.ts). The route pages navigate to the layer picker and the help page.
import { computed, onMounted, ref } from 'vue'
import { useServices } from '~/composables/useServices'
import type { AlertMode, AlertSettings, ChannelKey } from '@rocks/core/ports'
import type { SetupAction } from '~/lib/alerts/setup'
import { useAlertsStore } from '~/stores/alerts'
import { useDataStore } from '~/stores/data'
import { useSettingsStore } from '~/stores/settings'
import AlertsView from './AlertsView.vue'

const emit = defineEmits<{ layers: []; help: [] }>()

const { clock, alerts } = useServices()
const store = useAlertsStore()
const data = useDataStore()
const settings = useSettingsStore()
const c = store.controller
const chain = store.chain

const s = computed(() => store.state)
const forgot = ref(false)
const layerSummary = computed(() => {
  const keys = new Set(s.value.prefs.settings.layerKeys)
  return { on: data.layers.filter((l) => keys.has(l.key)).length, total: data.layers.length }
})
const exploringAvailable = computed(() => s.value.capabilities?.backgroundService === true || s.value.prefs.mode === 'exploring')
const offsetMin = computed(() => clock.offsetMinutes(s.value.status?.startedAtMs ?? clock.now()))

// Reads the phone again on open: the person may have changed something in its settings since the page last looked.
onMounted(() => void c.refresh())

// Choosing a mode is the only tap needed (decision I-28): the chain does each step that is still missing, one after
// another. The card's one button carries on with the chain from where it stopped (ask again, the phone's settings, start).
function onAction(a: SetupAction): void {
  void chain.act(a)
}
function onMode(m: AlertMode): void {
  forgot.value = false
  void chain.choose(m)
}
function onChange(patch: Partial<AlertSettings>): void {
  void c.changeSettings(patch)
}
async function onForget(): Promise<void> {
  forgot.value = await c.forget()
}
</script>

<template>
  <AlertsView
    :mode="s.prefs.mode" :setup="s.setup" :status="s.status" :settings="s.prefs.settings" :units="settings.units" :offset-min="offsetMin"
    :busy="s.busy" :start-problem="s.startProblem" :layer-summary="layerSummary" :exploring-available="exploringAvailable"
    :phone="alerts.available" :forgot="forgot" :iphone="s.capabilities?.platform === 'ios'" :continue-only="store.asksPlainly" :quiet-for-speed="s.quietForSpeed"
    @mode="onMode" @action="onAction" @disclosure-continue="chain.acceptDisclosure()" @disclosure-cancel="chain.declineDisclosure()"
    @change="onChange" @layers="emit('layers')" @forget="onForget" @system="c.openSettings('notifications')"
    @fix-channel="(ch: ChannelKey) => c.openSettings('channel', ch)" @help="emit('help')"
  />
</template>
