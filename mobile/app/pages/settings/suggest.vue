<script setup lang="ts">
// S-22 Suggest a data source (a later milestone) (ux.md). Minimal first version.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_SUGGEST, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('suggest.title')" testid="settings-suggest" @back="back" />
</template>
