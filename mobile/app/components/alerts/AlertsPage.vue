<script setup lang="ts">
// Nearby alerts, the container (ux.md S-16): reads the alerts store and turns the person's taps into its calls. The
// permissions are asked only from here, only after the screen that explains them (the disclosure, the notification
// words, the location explainer), and only from a tap. The route pages navigate to the layer picker and the help page.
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

function onAction(a: SetupAction): void {
  switch (a) {
    case 'accept_disclosure':
      return void c.acceptDisclosure()
    case 'request_notifications':
      return void c.requestNotifications()
    case 'request_location':
      return void c.requestLocation()
    case 'open_notification_settings':
      return void c.openSettings('notifications')
    case 'open_app_settings':
      return void c.openSettings('app')
    case 'open_location_settings':
      return void c.openSettings('location')
    case 'start':
    case 'resume':
      return void c.start()
    case 'stop':
      return void c.stop()
    case 'none':
  }
}
function onMode(m: AlertMode): void {
  forgot.value = false
  void c.setMode(m)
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
    :phone="alerts.available" :forgot="forgot"
    @mode="onMode" @action="onAction" @disclosure-continue="c.acceptDisclosure()" @disclosure-cancel="c.declineDisclosure()"
    @change="onChange" @layers="emit('layers')" @forget="onForget" @system="c.openSettings('notifications')"
    @fix-channel="(ch: ChannelKey) => c.openSettings('channel', ch)" @help="emit('help')"
  />
</template>
