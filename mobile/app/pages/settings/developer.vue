<script setup lang="ts">
// S-23 Developer corner (ux.md). The container is components/settings/DeveloperPage.vue. Hidden until turned on
// (About, seven taps on the version) or in a debug build: reached otherwise, it goes back to About.
import { onMounted, ref } from 'vue'
import { t } from '@rocks/core/text'
import DeveloperPage from '~/components/settings/DeveloperPage.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { isDevOn } from '~/components/settings/devCorner'
import { useServices } from '~/composables/useServices'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_DEVELOPER, window.history.state?.back)
const { prefs, config, log } = useServices()
const allowed = ref(config.build !== 'release')

onMounted(async () => {
  allowed.value = await isDevOn(prefs, config.build)
  if (!allowed.value) void router.replace(ROUTE.SETTINGS_ABOUT)
})

// The data store owns checking for new places and reinstalling the bundled ones; until it is wired here the
// buttons are logged and say nothing.
const dataStatus = ref<string | null>(null)
function checkData(): void {
  log.info('dev', 'check for new places asked')
}
function resetPlaces(): void {
  log.info('dev', 'bundled places asked')
}
</script>

<template>
  <RoutePage :title="t('dev.title')" testid="settings-developer" @back="back">
    <DeveloperPage v-if="allowed" :data-version="null" :data-status="dataStatus" :busy="false" @check-data="checkData" @reset-places="resetPlaces" />
  </RoutePage>
</template>
