<script setup lang="ts">
// Where the nearby card lives (ux.md S-17): an overlay, not a layer (no back entry), a polite live region under the top
// bar. There is never more than one card: the store holds one model and a new alert replaces it. It does not cover the
// bottom controls. Mounted once by the boot plugin, over whatever screen the person is on. The same place holds the
// one-time card offering alerts at the first Locate after "Not now" (decision I-27); a nearby card goes first.
import { computed } from 'vue'
import { useAccountStore } from '~/stores/account'
import { useAlertsStore } from '~/stores/alerts'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useLayoutStore } from '~/stores/layout'
import NearbyCard from './NearbyCard.vue'
import OfferCard from './OfferCard.vue'

const props = defineProps<{
  openPlace: (id: string) => void
  openPlaces: (ids: string[]) => void
  openWay: (id: string) => void
}>()

const store = useAlertsStore()
const data = useDataStore()
const connectivity = useConnectivityStore()
const account = useAccountStore()
const layout = useLayoutStore()

const model = computed(() => store.card)
const photoBase = computed(() => data.places?.info.photoBase ?? '')
const ids = computed(() => model.value?.places.map((p) => p.placeId) ?? [])

function open(): void {
  const m = model.value
  if (m === null) return
  const all = ids.value
  store.controller.dismissCard()
  if (m.kind === 'single' && all[0] !== undefined) props.openPlace(all[0])
  else props.openPlaces(all)
}
function directions(): void {
  const id = ids.value[0]
  store.controller.dismissCard()
  if (id !== undefined) props.openWay(id)
}
</script>

<template>
  <div
    class="nearby-host" :class="{ wide: layout.wide }" :style="{ '--cover-left': `${layout.coverLeft}px` }"
    role="status" aria-live="polite" data-testid="nearby-host"
  >
    <NearbyCard
      v-if="model"
      :model="model" :photo-base="photoBase" :online="connectivity.online" :can-mark="account.canWrite"
      @open="open" @visited="store.cardVisited()" @directions="directions" @not-now="store.controller.cardNotNow()" @dismiss="store.controller.dismissCard()"
    />
    <OfferCard v-else-if="store.offerCard" :while-open="store.offerMode === 'whileOpen'" @on="store.offerActions.cardTurnOn()" @no="store.offerActions.cardNo()" />
  </div>
</template>

<style scoped>
.nearby-host { position: fixed; z-index: 50; left: 0; right: 0; top: calc(var(--safe-top) + 64px); pointer-events: none; }
/* A wide window (ux.md 1.5): under the search bar, as wide as it, beside an open side panel. The host is outside the
   app's frame, so the layout comes from the layout store as a class and a variable. */
.nearby-host.wide { left: var(--cover-left); right: auto; width: calc(100% - var(--cover-left)); max-width: calc(32rem + var(--safe-left)); }
.nearby-host > * { pointer-events: auto; }
</style>
