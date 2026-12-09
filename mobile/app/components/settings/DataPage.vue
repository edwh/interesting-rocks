<script setup lang="ts">
// S-19 Places on this phone, the container (ux.md section C, P): the status of the active places, "Check for
// updates" (usePlacesStatus), and the update choice kept in the settings store. The download comes with updates
// over the network.
import { useSettingsStore } from '~/stores/settings'
import { usePlacesStatus } from './usePlacesStatus'
import DataView from './DataView.vue'

const { status, check, runCheck } = usePlacesStatus()
const settings = useSettingsStore()
</script>

<template>
  <DataView
    :count="status?.count ?? null"
    :data-date="status?.dataDate ?? null"
    :size-bytes="null"
    :state="check"
    :mode="settings.values.dataMode"
    @check="runCheck"
    @mode="(value) => settings.change({ key: 'dataMode', value })"
  />
</template>
