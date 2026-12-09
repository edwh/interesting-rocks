<script setup lang="ts">
// The place card layer (ux.md S-08, container). It reads the place, gives `PlaceCard` its props and turns its events
// into store and port calls. The layer host mounts it with the `placeId` given to `openLayer` (or the layer key).
import { computed, ref } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { PlaceActions } from '~/lib/place/actions'
import type { ActionPlace } from '~/lib/place/actions'
import { copyText } from '~/lib/place/clipboard'
import { useCardData } from '~/lib/place/useCardData'
import { useMarksStore } from '~/stores/marks'
import { useUiStore } from '~/stores/ui'
import BottomSheet from '~/components/ui/BottomSheet.vue'
import type { SheetSnap } from '~/components/ui/BottomSheet.vue'
import PlaceCard from './PlaceCard.vue'

const props = defineProps<{ placeId?: string; layerKey?: string }>()
const emit = defineEmits<{ close: [] }>()

const id = computed(() => props.placeId ?? props.layerKey ?? '')
const ui = useUiStore()
const marks = useMarksStore()
const { links, haptics, share } = useServices()
const data = useCardData(() => id.value)

const snap = ref<SheetSnap>('half')
const title = computed(() => data.model.value?.name ?? t('common.loading'))

/** What an action needs of this place: what to save and where More info goes. */
const place = computed<ActionPlace | null>(() => {
  const m = data.model.value
  const target = data.target.value
  if (m === null) return null
  const fromMark = marks.visited.get(id.value)?.snap ?? marks.wanted.get(id.value)?.snap
  return {
    snap: {
      placeId: m.id,
      name: m.name,
      layer: target?.layerKey ?? fromMark?.layer ?? '',
      lat5: target?.lat5 ?? fromMark?.lat5 ?? 0,
      lon5: target?.lon5 ?? fromMark?.lon5 ?? 0,
    },
    moreUrl: m.moreUrl,
  }
})

const actions = new PlaceActions({
  marks,
  toast: (text, action) => ui.toast(text, action),
  links,
  haptics,
  copy: (text) => copyText(text),
  online: () => data.online.value,
  showOnMap: (placeId, zoom) => {
    const target = data.target.value
    if (target && placeId === id.value) data.source.value?.map.flyTo([target.lat5 / 1e5, target.lon5 / 1e5], zoom)
  },
  closeCard: () => emit('close'),
  share,
  siteUrl: () => data.source.value?.siteUrl() ?? '',
})

function withPlace(run: (p: ActionPlace) => void | Promise<void>): void {
  const p = place.value
  if (p !== null) void run(p)
}

function openWay(): void {
  ui.openLayer(LAYER.WAY, { key: id.value, props: { placeId: id.value } })
}
function openPhotos(index: number): void {
  ui.openLayer(LAYER.VIEWER, { key: id.value, props: { placeId: id.value, index } })
}
</script>

<template>
  <BottomSheet :title="title" :snap="snap" testid="card" @close="emit('close')" @snap="snap = $event">
    <p v-if="data.state.value === 'loading'" class="loading" data-testid="card-loading">{{ t('common.loading') }}</p>
    <PlaceCard
      v-else-if="data.model.value"
      :model="data.model.value"
      :chip="data.chip.value"
      :today="data.today.value"
      @visit="(_i, date) => withPlace((p) => actions.visit(p, date))"
      @want="(_i, on) => withPlace((p) => actions.want(p, on))"
      @directions="withPlace((p) => actions.directions(p))"
      @more="withPlace((p) => actions.more(p))"
      @copy-coordinates="(text) => void actions.copyCoordinates(text)"
      @show-on-map="withPlace((p) => actions.showOnMap(p))"
      @open-way="openWay"
      @open-photos="openPhotos"
    />
  </BottomSheet>
</template>

<style scoped>
.loading { margin: var(--s-6) 0; color: var(--muted); }
</style>
