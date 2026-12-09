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
import { useServices } from '~/composables/useServices'
import { useAccountStore } from '~/stores/account'
import { useAdNetworkStore } from '~/stores/adNetwork'
import { useUiStore } from '~/stores/ui'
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

// "Advertising choices" (decision I-38): Google's form, offered when its consent kit says the choice must be changeable.
const net = useAdNetworkStore()
const ui = useUiStore()
const { log } = useServices()
function adChoices(): void {
  net.showChoices().catch((e: unknown) => {
    log.warn('ads', 'the advertising choices could not be opened', { error: e instanceof Error ? e.message : String(e) })
    ui.toast(t('settings.ad_choices_failed'))
  })
}
</script>

<template>
  <SettingsView
    :values="values"
    :summaries="{ alerts: alertsSub(chrome.menuState.value), account: accountSummary, data: dataSummary }"
    :ad-choices="net.choicesOffered"
    @change="change"
    @open="(target) => emit('open', target)"
    @ad-choices="adChoices"
  />
</template>
