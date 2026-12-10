<script setup lang="ts">
// S-21 About (ux.md). The container is components/about/AboutPage.vue; this file navigates.
import { t } from '@rocks/core/text'
import AboutPage from '~/components/about/AboutPage.vue'
import type { AboutTarget } from '~/components/about/AboutView.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { usePlacesStatus } from '~/components/settings/usePlacesStatus'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_ABOUT, window.history.state?.back)

const { status } = usePlacesStatus()

const TO: Record<Exclude<AboutTarget, 'source'>, string> = {
  credits: ROUTE.SETTINGS_CREDITS,
  licences: ROUTE.SETTINGS_LICENCES,
  privacy: ROUTE.SETTINGS_PRIVACY,
  rules: ROUTE.SETTINGS_RULES,
  suggest: ROUTE.SETTINGS_SUGGEST,
  developer: ROUTE.SETTINGS_DEVELOPER,
}
</script>

<template>
  <RoutePage :title="t('about.title')" testid="settings-about" @back="back">
    <AboutPage :data-date="status?.dataDate ?? null" @open="(target) => router.push(TO[target])" />
  </RoutePage>
</template>
