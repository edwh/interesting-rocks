<script setup lang="ts">
// S-19 Places on this phone (ux.md). The container is components/settings/DataPage.vue.
import { t } from '@rocks/core/text'
import DataPage from '~/components/settings/DataPage.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_DATA, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('data.title')" testid="settings-data" @back="back">
    <DataPage />
  </RoutePage>
</template>
