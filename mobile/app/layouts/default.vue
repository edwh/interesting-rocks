<script setup lang="ts">
// The frame everything stands in (ux.md 1.3): the page (the map or a route), the layers over it, the snackbar, the
// notes start-up can raise, and the start-up screen until the places are open. The page is hidden from readers and
// inert while a sheet or full-height layer is open (data-map-root).
//
// The advertisement slot (ux.md S-25, decisions.md I-21) is the last row, under the frame and never inside it. The frame
// ends at --ad-slot-h, the slot's height when it shows and 0 when it does not, and is the containing block of everything
// fixed inside it, so the map, its bottom row and credit, the sheets, the full-height layers, the route pages, the
// snackbars and the dialogs all end above the slot: nothing can be under it or cover it.
//
// The root also carries the layout (ux.md 1.5): class is-wide and data-layout from the layout store, the widths of a
// side panel and the drawer (--side-w, --drawer-w, core's constants) and --cover-left, the part of the map at the
// left an open side panel covers, which the map's controls, the search bar and the credit keep clear of.
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute } from 'vue-router'
import { DRAWER_WIDTH, LAYER, SIDE_PANEL_WIDTH } from '@rocks/core/nav'
import { useBackButton } from '~/composables/useBackButton'
import { ROUTE } from '~/lib/routes'
import { useAdNetworkStore } from '~/stores/adNetwork'
import { useAdHoldsStore } from '~/stores/ads'
import { useAlertsStore } from '~/stores/alerts'
import { useAppStore } from '~/stores/app'
import { useDataStore } from '~/stores/data'
import { useFiltersStore } from '~/stores/filters'
import { useLayoutStore } from '~/stores/layout'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import AdSlot from '~/components/ads/AdSlot.vue'
import AppToasts from '~/components/ui/AppToasts.vue'
import LayerHost from '~/components/ui/LayerHost.vue'
import StartScreen from '~/components/ui/StartScreen.vue'
import StatusBanners from '~/components/ui/StatusBanners.vue'
import UpdateScreen from '~/components/ui/UpdateScreen.vue'
import { useUpgradeStore } from '~/stores/upgrade'
import { useBrowseWiring } from '~/lib/list/useBrowseWiring'

const app = useAppStore()
// The Update screen (S-28, REQ-26): over everything, and the app under it inert.
const upgrade = useUpgradeStore()
const { mapVisible, fatal, progress, banners, notices } = storeToRefs(app)
useBackButton()
// What the sheets and the route pages read of the app (the places, the layers, my position, the marks) for as long as
// the frame stands, whichever page is showing.
useBrowseWiring()

// No advertisement on first start (the Welcome sheet), a permission explanation, the sign-in and account screens or
// the start-up and failure screen (I-21).
const NO_AD_ROUTES: readonly string[] = [ROUTE.SIGNIN, ROUTE.ACCOUNT, ROUTE.ACCOUNT_DELETE]
const route = useRoute()
const ui = useUiStore()
const holds = useAdHoldsStore()
const adShown = computed(() => mapVisible.value && !upgrade.blocked && !NO_AD_ROUTES.includes(route.path) && !ui.has(LAYER.WELCOME) && !holds.held)

// "New on the map" (ux.md S-19): the layers an update added, until the note is closed, and whether any is still off.
const data = useDataStore()
const filters = useFiltersStore()
const newLayers = computed(() =>
  data.newLayers.length === 0 ? null : { names: data.newLayers.map((l) => l.name), off: data.newLayers.some((l) => !filters.layerOn(l)) },
)

// The thank you for a correction that is on the map (ux.md S-13, decision I-97), until it is closed or the place is opened.
const reports = useReportsStore()
reports.watchForThanks()
const router = useRouter()
async function seePlace(placeId: string): Promise<void> {
  // The last one looked at was all there was to say; with several, the note waits for the others.
  if (reports.thanks?.places.length === 1) await reports.closeThanks()
  if (route.path !== ROUTE.MAP) await router.push(ROUTE.MAP)
  ui.openLayer(LAYER.CARD, { key: placeId, props: { placeId } })
}

const layout = useLayoutStore()
// The advertising network (decision I-38): where this copy of the app has it, its banner waits until the Welcome sheet
// and the offer of nearby alerts are done with this start; the slot grows to the banner's height when that is taller.
// Where it is absent (a browser, a phone build without the AdMob ids) neither ever changes.
const net = useAdNetworkStore()
const settings = useSettingsStore()
const networkReady = computed(() => !net.absent && settings.welcomeSeen && !ui.has(LAYER.WELCOME) && useAlertsStore().offerSettled)
const rootStyle = computed(() => ({
  '--side-w': `${SIDE_PANEL_WIDTH}px`,
  '--drawer-w': `${DRAWER_WIDTH}px`,
  '--cover-left': `${layout.coverLeft}px`,
  '--ad-slot-inner': `${net.slotHeight}px`,
}))
</script>

<template>
  <div
    class="app-root" :class="{ 'has-ad': adShown, 'is-wide': layout.wide, 'side-open': layout.sideOpen }"
    :style="rootStyle" :data-layout="layout.wide ? 'wide' : 'narrow'" :inert="upgrade.blocked || undefined" :aria-hidden="upgrade.blocked || undefined" data-testid="app-root"
  >
    <div class="app-frame" data-testid="app-frame">
      <main class="app-main" data-map-root data-testid="main"><slot v-if="mapVisible" /></main>
      <template v-if="mapVisible">
        <StatusBanners
          :banners="banners" :notices="notices" :newer="upgrade.newer" :new-layers="newLayers" :thanks="reports.thanks"
          @retry-pins="app.retryPins()" @update="upgrade.openStore()" @dismiss-newer="upgrade.dismiss()" @close-new-layers="data.closeNewLayers()"
          @close-thanks="reports.closeThanks()" @see-place="seePlace"
        />
        <LayerHost />
      </template>
      <AppToasts />
      <StartScreen v-if="!mapVisible" :fatal="fatal" :progress="progress" @retry="app.retry()" @reinstall="app.reinstall()" />
    </div>
    <AdSlot v-if="adShown" :network-ready="networkReady" />
  </div>
  <UpdateScreen v-if="upgrade.blocked" @update="upgrade.openStore()" />
</template>

<style scoped>
.app-root { --ad-slot-h: 0px; position: fixed; inset: 0; overflow: hidden; }
/* --ad-slot-inner is 50 px, or the network banner's height when that is taller (at most 90 px; decision I-38). */
.app-root.has-ad { --ad-slot-h: calc(var(--ad-slot-inner, 50px) + var(--safe-bottom)); }
/* contain: layout makes the frame the containing block of its fixed descendants, so their inset 0 ends at the slot. */
.app-frame { position: absolute; top: 0; left: 0; right: 0; bottom: var(--ad-slot-h); contain: layout; overflow: hidden; }
/* With the slot showing, the slot clears the gesture bar: inside the frame the bottom inset is 0. */
.app-root.has-ad .app-frame { --safe-bottom: 0px; }
.app-main { position: absolute; inset: 0; overflow: auto; }
</style>
