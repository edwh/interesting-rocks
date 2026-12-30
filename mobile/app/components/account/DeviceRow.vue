<script setup lang="ts">
// One device of the account (ux.md S-15): this phone is "This phone" with its model beside it and the day it signed in; any
// other is its model (or "Unnamed device") with the day it was last used and its own Sign out.
import { computed } from 'vue'
import { fmtDate } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { DeviceView } from '~/lib/account/side'

const props = defineProps<{ device: DeviceView }>()
const emit = defineEmits<{ signOut: [] }>()

const label = computed(() => props.device.label ?? t('account.device_unnamed'))
const name = computed(() => (props.device.current ? t('account.this_device') : label.value))
const when = computed(() =>
  props.device.current
    ? t('account.device_in', { date: fmtDate(props.device.createdDay, 'short') })
    : t('account.device_used', { date: fmtDate(props.device.lastSeenDay, 'short') }),
)
</script>

<template>
  <li class="device" data-testid="device-row" :data-current="device.current ? 'true' : undefined">
    <div class="device-text">
      <span class="device-name" data-testid="device-name">{{ name }}</span>
      <span v-if="device.current && device.label" class="device-model">{{ device.label }}</span>
      <span class="device-when">{{ when }}</span>
    </div>
    <button v-if="!device.current" type="button" class="device-out" data-testid="device-out" :aria-label="t('account.device_out', { label })" @click="emit('signOut')">
      {{ t('signin.out') }}
    </button>
  </li>
</template>

<style scoped>
.device { display: flex; align-items: center; gap: var(--s-4); min-height: var(--target); padding: var(--s-4) 0; }
.device + .device { border-top: 1px solid var(--rule); }
.device-text { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; column-gap: var(--s-3); }
.device-name { font-weight: 600; }
.device-model { color: var(--muted); }
.device-when { flex-basis: 100%; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.device-out { min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit; }
</style>
