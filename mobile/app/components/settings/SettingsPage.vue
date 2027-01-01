<script setup lang="ts">
// S-20 Settings, the container (ux.md section C, P): reads the settings store, gives the view its values and
// summaries, and turns its changes into store calls (applied at once, remembered). The rows go out as `open`; the
// route file navigates.
//
// The Nearby alerts row follows the alerts chrome; the Account row says "Not signed in" or the signed-in address.
import { computed, inject } from 'vue'
import { t } from '@rocks/core/text'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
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

// People whose photos and comments are hidden on this phone (photos.md 9.2, comments.md 3.4: one list for both): the row shows
// only while photos or comments are on and somebody is hidden.
const access = inject(ACCOUNT_ACCESS_KEY, null)
const hiddenPeople = computed(() => ((access?.photosOn.value === true || access?.commentsOn.value === true) && settings.hiddenPeople > 0 ? settings.hiddenPeople : null))
function unhide(): void {
  void settings.unhide()
}

// "Advertising choices" (decision I-38): Google's form, offered when its consent kit says the choice must be changeable.
const net = useAdNetworkStore()
const ui = useUiStore()
const { log, config } = useServices()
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
    :hidden-people="hiddenPeople"
    :online-map="config.tileUrl !== ''"
    :email="account.email"
    @change="change"
    @unhide="unhide"
    @open="(target) => emit('open', target)"
    @ad-choices="adChoices"
  />
</template>
