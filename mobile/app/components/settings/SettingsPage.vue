<script setup lang="ts">
// S-20 Settings, the container (ux.md section C, P): reads the settings store, gives the view its values and
// summaries, and turns its changes into store calls (applied at once, remembered). The rows go out as `open`; the
// route file navigates.
//
// The Nearby alerts row follows the alerts chrome; the Account row says "Not signed in" or the signed-in address.
import { computed } from 'vue'
import { t } from '@rocks/core/text'
import { alertsSub } from '~/components/menu/menuRows'
import { useAlertsChrome } from '~/composables/useAlertsChrome'
import { useAccountStore } from '~/stores/account'
import { useSettingsStore } from '~/stores/settings'
import SettingsView from './SettingsView.vue'
import type { SettingsChange, SettingsTarget, SettingsValues } from './settingsModel'

defineProps<{ dataSummary: string }>()
const emit = defineEmits<{ open: [target: SettingsTarget] }>()

const settings = useSettingsStore()
const chrome = useAlertsChrome()
const account = useAccountStore()
const accountSummary = computed(() => account.email ?? t('settings.account_out'))
const values = computed<SettingsValues>(() => {
  const v = settings.values
  return { units: v.units, theme: v.theme, contrast: v.contrast, textSize: v.textSize, onlineTiles: v.onlineTiles }
})

function change(c: SettingsChange): void {
  settings.change(c)
}
</script>

<template>
  <SettingsView
    :values="values"
    :summaries="{ alerts: alertsSub(chrome.menuState.value), account: accountSummary, data: dataSummary }"
    @change="change"
    @open="(target) => emit('open', target)"
  />
</template>
