// What the three screens about one place need (the card, the photo viewer, Which way?): the place read from the
// places database, its layer, and the person's own marks, with the pieces made ready for drawing. The places
// database and the map's few commands arrive through the browse seam, the way the list reaches them; the position and
// the marks through their own stores. Nothing here has rules of its own: the rules are in card-model.ts and way.ts.
import { computed, ref, shallowRef, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { todayLocal } from '@rocks/core/places'
import type { LayerRow, PlaceCard, PlaceRow } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { useBrowseStore } from '~/lib/list/browse'
import type { BrowseSource } from '~/lib/list/browse'
import { useFiltersStore } from '~/stores/filters'
import { useLocationStore } from '~/stores/location'
import { useMarksStore } from '~/stores/marks'
import { buildCard, buildRemovedCard, distanceChip } from './card-model'
import type { CardModel, DistanceChip } from './card-model'
import { hiddenByFilters } from './hidden'

export type CardState = 'loading' | 'ready' | 'removed'

interface Loaded {
  row: PlaceRow
  card: PlaceCard
  layer: LayerRow
  photoBase: string
}

export interface CardData {
  state: Ref<CardState>
  model: ComputedRef<CardModel | null>
  chip: ComputedRef<DistanceChip | null>
  /** The place's position and approximateness, for Which way?; null until it is known. */
  target: ComputedRef<{ lat5: number; lon5: number; approx: boolean; name: string; layerKey: string } | null>
  source: ComputedRef<BrowseSource | null>
  today: ComputedRef<string>
  online: ComputedRef<boolean>
  /** Reads the place again (the database was replaced, or a retry). */
  reload: () => Promise<void>
}

/** `id` is the place's id (the layer key of the card). */
export function useCardData(id: () => string): CardData {
  const { clock, log } = useServices()
  const browse = useBrowseStore()
  const marks = useMarksStore()
  const filters = useFiltersStore()
  const location = useLocationStore()

  const state = ref<CardState>('loading')
  const loaded = shallowRef<Loaded | null>(null)
  let seq = 0

  const source = computed(() => browse.source)
  const today = computed(() => todayLocal(clock))

  async function reload(): Promise<void> {
    const mine = ++seq
    const places = source.value?.places() ?? null
    if (places === null) {
      state.value = 'loading'
      return
    }
    try {
      let row = await places.byId(id())
      if (row === null) {
        // A saved id that a data update renamed leads to its new id (data.md aliases).
        const alias = (await places.aliases([id()])).get(id())
        if (alias) row = await places.byId(alias)
      }
      const card = row ? await places.card(row.n) : null
      if (mine !== seq) return
      const layer = row ? places.info.layers.find((l) => l.idx === row!.layer) : undefined
      if (row === null || card === null || layer === undefined) {
        loaded.value = null
        state.value = 'removed'
        return
      }
      loaded.value = { row, card, layer, photoBase: places.info.photoBase }
      state.value = 'ready'
    } catch (e) {
      if (mine !== seq) return
      log.warn('place', 'a place could not be read', { error: e instanceof Error ? e.message : String(e) })
      loaded.value = null
      state.value = 'removed'
    }
  }
  watch([id, () => source.value?.dataVersion()], () => void reload(), { immediate: true })
  // The browse seam may be attached after this screen opens (the page builds it at start).
  watch(source, () => void reload())

  const online = computed(() => source.value?.online() ?? false)
  const units = computed(() => source.value?.units() ?? 'mi')

  const model = computed<CardModel | null>(() => {
    const visitedOn = marks.visited.get(id())?.on ?? null
    const wanted = marks.wanted.has(id())
    const l = loaded.value
    if (state.value === 'loading') return null
    if (l === null) {
      // A place that is not in the map any more: shown from the phone's own copy (S-11), or by its id alone.
      const snap = (marks.visited.get(id()) ?? marks.wanted.get(id()))?.snap ?? { placeId: id(), name: id(), layer: '' }
      const layer = source.value?.layers().find((x) => x.key === snap.layer)
      return buildRemovedCard({ snap, layerName: layer?.name ?? null, layerColor: layer?.color ?? '', layerIcon: layer?.icon ?? '', visitedOn, wanted })
    }
    const f = filters.filters
    const hidden = hiddenByFilters(l.row, {
      filters: f,
      layers: source.value?.layers() ?? [],
      visited: marks.visitedIds,
      wanted: marks.wantedIds,
      near: filters.nearArea(units.value, source.value?.position() ?? null),
    })
    return buildCard({
      card: l.card,
      layer: l.layer,
      photoBase: l.photoBase,
      visitedOn,
      wanted,
      currentYear: Number(today.value.slice(0, 4)),
      hiddenByFilters: hidden,
      online: online.value,
    })
  })

  const chip = computed(() => {
    const l = loaded.value
    return l === null ? null : distanceChip(location.fix, l.row, units.value)
  })
  const target = computed(() => {
    const l = loaded.value
    return l === null ? null : { lat5: l.row.lat5, lon5: l.row.lon5, approx: l.row.approx === 1, name: l.row.name, layerKey: l.layer.key }
  })

  return { state, model, chip, target, source, today, online, reload }
}
