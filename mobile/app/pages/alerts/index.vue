<script setup lang="ts">
// S-16 Nearby alerts (ux.md). The container is components/alerts/AlertsPage.vue; this file navigates. It replaces the
// stand-in page: Settings and the menu lead here once this route exists (components/settings/later.ts `laterOr`).
import { t } from '@rocks/core/text'
import AlertsPage from '~/components/alerts/AlertsPage.vue'
import { goBack } from '~/components/alerts/back'
import RoutePage from '~/components/settings/RoutePage.vue'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.ALERTS, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('alerts.title')" testid="alerts" @back="back">
    <AlertsPage @layers="router.push(ROUTE.ALERTS_LAYERS)" @help="router.push(ROUTE.ALERTS_HELP)" />
  </RoutePage>
</template>
