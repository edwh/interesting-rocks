<script setup lang="ts">
// S-21 About (ux.md). Minimal first version: the rows that lead on.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import SettingRow from '~/components/settings/SettingRow.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_ABOUT, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('about.title')" testid="settings-about" @back="back">
    <p>{{ t('about.lede') }}</p>
    <SettingRow :label="t('about.credits')" @open="router.push(ROUTE.SETTINGS_CREDITS)" />
    <SettingRow :label="t('about.licences')" @open="router.push(ROUTE.SETTINGS_LICENCES)" />
    <SettingRow :label="t('about.privacy')" @open="router.push(ROUTE.SETTINGS_PRIVACY)" />
    <SettingRow :label="t('about.suggest')" @open="router.push(ROUTE.SETTINGS_SUGGEST)" />
  </RoutePage>
</template>
