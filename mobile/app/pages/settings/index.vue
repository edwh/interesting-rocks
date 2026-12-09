<script setup lang="ts">
// S-20 Settings (ux.md). The container is components/settings/SettingsPage.vue; this file navigates.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import SettingsPage from '~/components/settings/SettingsPage.vue'
import { goBack } from '~/components/settings/back'
import { laterOr } from '~/components/settings/later'
import type { SettingsTarget } from '~/components/settings/settingsModel'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS, window.history.state?.back)

function open(target: SettingsTarget): void {
  const to: Record<SettingsTarget, string> = {
    alerts: laterOr(router, ROUTE.ALERTS, 'alerts'),
    account: laterOr(router, ROUTE.ACCOUNT, 'account'),
    data: ROUTE.SETTINGS_DATA,
    about: ROUTE.SETTINGS_ABOUT,
  }
  void router.push(to[target])
}
</script>

<template>
  <RoutePage :title="t('settings.title')" testid="settings" @back="back">
    <SettingsPage data-summary="" @open="open" />
  </RoutePage>
</template>
