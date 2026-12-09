<script setup lang="ts">
// "Recent visits" on the place card, the container: asks the reports store for the place's community status when the card
// shows it (the cached answer at once, a fresh one when online), and draws it with CommunityStatus. Nothing with no server
// address (ux.md S-23) or no account side.
import { computed, watch } from 'vue'
import { communityView, type CommunityView } from '@rocks/core/reports'
import { useServices } from '~/composables/useServices'
import { useCardReports } from '~/lib/reports/useCardReports'
import { useConnectivityStore } from '~/stores/connectivity'
import CommunityStatus from './CommunityStatus.vue'

const props = defineProps<{ placeId: string }>()

const { clock } = useServices()
const side = useCardReports()
const connectivity = useConnectivityStore()

watch(
  () => props.placeId,
  (id) => {
    if (side === null || !side.access.configured.value || id === '') return
    const { reports } = side
    // start() registers the community job once, so the cache follows the changes feed from then on.
    void reports.start().then(() => reports.watchPlace(id))
  },
  { immediate: true },
)

const view = computed<CommunityView | null>(() => {
  if (side === null || !side.access.configured.value) return null
  const now = clock.now()
  const cached = side.reports.community.get(props.placeId) ?? null
  return communityView(cached, { nowMs: now, online: connectivity.online, offsetMinutes: clock.offsetMinutes(now) })
})
</script>

<template>
  <CommunityStatus v-if="view" :view="view" />
</template>
