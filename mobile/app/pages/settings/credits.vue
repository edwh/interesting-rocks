<script setup lang="ts">
// S-21 Credits and sources (ux.md). The container is components/about/CreditsPage.vue. The layers are those of
// the places database on the phone (PlacesStore info), reached through the browse seam that the map page attaches;
// the data store, when it lands, is the better owner of them.
import { computed } from 'vue'
import { t } from '@rocks/core/text'
import CreditsPage from '~/components/about/CreditsPage.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { useBrowseStore } from '~/lib/list/browse'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_CREDITS, window.history.state?.back)

const browse = useBrowseStore()
const layers = computed(() => {
  const s = browse.source
  const fromPlaces = s?.places()?.info.layers ?? s?.layers() ?? []
  return fromPlaces.length > 0 ? fromPlaces : null
})
</script>

<template>
  <RoutePage :title="t('credits.title')" testid="settings-credits" @back="back">
    <CreditsPage :layers="layers" :licence-notice="null" />
  </RoutePage>
</template>
