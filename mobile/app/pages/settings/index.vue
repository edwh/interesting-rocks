<script setup lang="ts">
// S-20 Settings (ux.md). Minimal first version: the rows that lead on.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import SettingRow from '~/components/settings/SettingRow.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('settings.title')" testid="settings" @back="back">
    <SettingRow :label="t('settings.data')" @open="router.push(ROUTE.SETTINGS_DATA)" />
    <SettingRow :label="t('settings.about')" @open="router.push(ROUTE.SETTINGS_ABOUT)" />
  </RoutePage>
</template>
