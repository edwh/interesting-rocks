<script setup lang="ts">
// S-19 Places on this phone (ux.md). Minimal first version.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_DATA, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('data.title')" testid="settings-data" @back="back" />
</template>
