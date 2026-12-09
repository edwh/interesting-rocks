<script setup lang="ts">
// If exploring keeps stopping (ux.md S-16, ROUTE.ALERTS_HELP).
import { t } from '@rocks/core/text'
import AlertsHelp from '~/components/alerts/AlertsHelp.vue'
import { goBack } from '~/components/alerts/back'
import RoutePage from '~/components/settings/RoutePage.vue'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.ALERTS_HELP, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('alerts.help.title')" testid="alerts-help-page" @back="back">
    <AlertsHelp />
  </RoutePage>
</template>
