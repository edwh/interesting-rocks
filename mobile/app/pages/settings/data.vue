<script setup lang="ts">
// S-19 Places on this phone (ux.md). The container is components/data/DataPage.vue (the data store's places, updates
// over the network and the saved places that left the map).
import { t } from '@rocks/core/text'
import DataPage from '~/components/data/DataPage.vue'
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
