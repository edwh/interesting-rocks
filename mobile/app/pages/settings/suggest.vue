<script setup lang="ts">
// S-22 Suggest a data source (ux.md). Reached only from the last row of About (D-UX-12). The container is
// components/reports/SuggestPage.vue.
import { t } from '@rocks/core/text'
import SuggestPage from '~/components/reports/SuggestPage.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_SUGGEST, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('suggest.title')" testid="settings-suggest" @back="back">
    <SuggestPage />
  </RoutePage>
</template>
