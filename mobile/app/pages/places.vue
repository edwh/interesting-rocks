<script setup lang="ts">
// S-11 Your places (ux.md). The container is components/marks/YourPlacesPage.vue; this file navigates. A place opens
// on the map, as a card (a card is a layer over the map, not a route).
import { nextTick } from 'vue'
import { LAYER } from '@rocks/core/nav'
import YourPlacesPage from '~/components/marks/YourPlacesPage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { startAddPlace } from '~/lib/places/addPlace'
import { useUiStore } from '~/stores/ui'

const router = useRouter()
const ui = useUiStore()

const back = () => goBack(router, ROUTE.PLACES, window.history.state?.back)

async function openPlace(id: string): Promise<void> {
  await router.replace(ROUTE.MAP)
  await nextTick()
  ui.openLayer(LAYER.CARD, { key: id, props: { placeId: id } })
}
async function showOnMap(): Promise<void> {
  await router.replace(ROUTE.MAP)
}
// Add a place opens over the map (ux.md S-26): the page goes back to the map first.
const access = useAccountAccess()
const { prefs } = useServices()
async function addPlace(): Promise<void> {
  await router.replace(ROUTE.MAP)
  await nextTick()
  await startAddPlace({ ui, access, prefs })
}
</script>

<template>
  <YourPlacesPage @back="back" @open-place="openPlace" @show-on-map="showOnMap" @add-place="addPlace" />
</template>
