<script setup lang="ts">
// S-21 Open-source licences (ux.md): the list the build made from what ships (mobile/modules/licences), fetched
// from beside the scripts; the development server has none, so the copy kept with the source is shown there.
import { onMounted, ref, shallowRef } from 'vue'
import { t } from '@rocks/core/text'
import LicencesList from '~/components/about/LicencesList.vue'
import { loadLicences } from '~/components/about/licences'
import type { LicenceFile } from '~/components/about/licences'
import RoutePage from '~/components/settings/RoutePage.vue'
import { useServices } from '~/composables/useServices'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_LICENCES, window.history.state?.back)

const app = useRuntimeConfig().app
const url = `${app.baseURL.replace(/\/$/, '')}/${app.buildAssetsDir.replace(/^\/|\/$/g, '')}/licences.json`
const { links, log } = useServices()
/** Google's terms for Play services (decision I-13) open outside the app. */
function openLink(u: string): void {
  void links.openExternal(u).catch((e: unknown) => log.warn('licences', 'could not open a link', { error: String(e) }))
}
const file = shallowRef<LicenceFile | null>(null)
const loading = ref(true)

onMounted(async () => {
  file.value = await loadLicences(
    async (u) => {
      const r = await fetch(u)
      return r.ok ? r.text() : null
    },
    url,
    () => import('~/assets/licences.json').then((m) => m.default),
  )
  loading.value = false
})
</script>

<template>
  <RoutePage :title="t('about.licences')" testid="settings-licences" @back="back">
    <LicencesList :file="file" :loading="loading" @open-link="openLink" />
  </RoutePage>
</template>
