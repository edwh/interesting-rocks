<script setup lang="ts">
// S-19 Places on this phone, the container (ux.md section C, P): the status of the active places and "Check for
// updates" (usePlacesStatus). The download and the auto-download choice come with updates over the network.
import { usePlacesStatus } from './usePlacesStatus'
import DataView from './DataView.vue'

const { status, check, runCheck } = usePlacesStatus()
</script>

<template>
  <DataView
    :count="status?.count ?? null"
    :data-date="status?.dataDate ?? null"
    :size-bytes="null"
    :state="check"
    @check="runCheck"
  />
</template>
