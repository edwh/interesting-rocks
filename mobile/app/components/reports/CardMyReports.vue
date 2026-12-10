<script setup lang="ts">
// "Your reports on this place" at the foot of the place card (ux.md S-08): the person's own visits logged here, newest first,
// the latest three with their status, and "All my reports". Read from the user database, so it works offline and signed out.
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { t } from '@rocks/core/text'
import { useCardReports } from '~/lib/reports/useCardReports'
import type { ReportItem } from '~/lib/reports/service'
import { ROUTE } from '~/lib/routes'
import { useConnectivityStore } from '~/stores/connectivity'
import ReportRow from './ReportRow.vue'
import OwnPhotos from '~/components/photos/OwnPhotos.vue'

const props = defineProps<{ placeId: string }>()

/** The card shows this many; the rest are in My reports. */
const CARD_MAX = 3

const side = useCardReports()
const connectivity = useConnectivityStore()
const router = useRouter()
const items = ref<ReportItem[]>([])

async function load(): Promise<void> {
  if (side === null || props.placeId === '') return
  items.value = (await side.reports.forPlace(props.placeId)).slice(0, CARD_MAX)
}
watch([() => props.placeId, () => side?.reports.items], () => void load(), { immediate: true })

const shown = computed(() => items.value)
</script>

<template>
  <section v-if="shown.length" class="mine" data-testid="card-mine">
    <h3 class="head">{{ t('card.mine.head') }}</h3>
    <ul class="list">
      <ReportRow v-for="i in shown" :key="i.id" :item="i" :online="connectivity.online" :show-place="false" :with-actions="false" />
    </ul>
    <button type="button" class="link" data-testid="card-mine-all" @click="router?.push(ROUTE.REPORTS)">{{ t('card.mine.all') }}</button>
  </section>
  <!-- "Your photos of this place", in every state (photos.md section 7); nothing while photos are off or there are none -->
  <OwnPhotos v-if="side !== null" :place-id="placeId" :heading="t('photo.mine_head')" />
</template>

<style scoped>
.mine { margin: 0 0 var(--s-6); }
.head {
  margin: 0; text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label); color: var(--muted); font-weight: 600;
}
.list { margin: 0; padding: 0; }
.link { border: 0; background: transparent; color: inherit; text-decoration: underline; min-height: var(--target); padding: 0; font: inherit; }
</style>
