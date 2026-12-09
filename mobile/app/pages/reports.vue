<script setup lang="ts">
// S-13 My reports (ux.md). The first, minimal form: the heading and the empty line. The list comes with the reports store.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.REPORTS, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('reports.title')" testid="reports" @back="back">
    <p data-testid="reports-empty">{{ t('reports.empty') }}</p>
  </RoutePage>
</template>
