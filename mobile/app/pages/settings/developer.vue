<script setup lang="ts">
// S-23 Developer corner (ux.md). The container is components/settings/DeveloperPage.vue. Hidden until turned on
// (About, seven taps on the version) or in a debug build: reached otherwise, it goes back to About.
import { onMounted, ref } from 'vue'
import { t } from '@rocks/core/text'
import DeveloperPage from '~/components/settings/DeveloperPage.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { isDevOn } from '~/components/settings/devCorner'
import { checkLine } from '~/components/settings/dataWords'
import { usePlacesStatus } from '~/components/settings/usePlacesStatus'
import { useServices } from '~/composables/useServices'
import { ROUTE } from '~/lib/routes'
import { useDataStore } from '~/stores/data'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_DEVELOPER, window.history.state?.back)
const { prefs, config, log } = useServices()
const allowed = ref(config.build !== 'release')

onMounted(async () => {
  allowed.value = await isDevOn(prefs, config.build)
  if (!allowed.value) void router.replace(ROUTE.SETTINGS_ABOUT)
})

// Checking for new places is the check of the data page. Putting the bundled places back is the data store's
// reinstall of the snapshot that came with the app; the map reloads its pins when it mounts again.
const { status, runCheck, refresh } = usePlacesStatus()
const data = useDataStore()
const dataStatus = ref<string | null>(null)
const checking = ref(false)
async function checkData(): Promise<void> {
  checking.value = true
  dataStatus.value = checkLine(await runCheck())
  checking.value = false
}
async function resetPlaces(): Promise<void> {
  checking.value = true
  try {
    await data.resetPlaces()
    await refresh()
    dataStatus.value = t('dev.reset_done')
    log.info('dev', 'the bundled places were put back')
  } catch (e) {
    log.error('dev', 'the bundled places could not be put back', { error: e instanceof Error ? e.message : String(e) })
    dataStatus.value = t('error.unknown')
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <RoutePage :title="t('dev.title')" testid="settings-developer" @back="back">
    <DeveloperPage v-if="allowed" :data-version="status?.dataVersion ?? null" :data-status="dataStatus" :busy="checking" @check-data="checkData" @reset-places="resetPlaces" />
  </RoutePage>
</template>
