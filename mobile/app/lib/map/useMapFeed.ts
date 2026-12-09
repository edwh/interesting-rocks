// Connects the filters store, the marks store and what the page knows (the layers, the open places store, the start
// point, a search result) to the map store. Call it once from the page's setup; it stops with the page. The getters
// must read reactive state (a store, a ref) so the feed notices changes.
import { onScopeDispose, watch } from 'vue'
import type { FilterLayer, NearArea } from '@rocks/core/filters'
import { useFiltersStore } from '~/stores/filters'
import { useMapStore } from '~/stores/map'
import type { MapLayerRow } from '~/stores/map'
import { useMarksStore } from '~/stores/marks'
import { useServices } from '~/composables/useServices'
import { MapFeed } from './feed'
import type { FeedDeps } from './feed'

export interface MapFeedSource {
  /** The opened places store, or null until the database is open. */
  places: FeedDeps['places']
  /** The layers of the open database (a `LayerRow` is both a `FilterLayer` and a `MapLayerRow`). */
  layers: () => ReadonlyArray<FilterLayer & MapLayerRow>
  near: () => NearArea | null
  searchRows: () => readonly number[] | null
}

export function useMapFeed(src: MapFeedSource): { stop: () => void } {
  const { log } = useServices()
  const filters = useFiltersStore()
  const marks = useMarksStore()
  const map = useMapStore()
  const feed = new MapFeed({
    places: src.places,
    publish: (spec, visited, wanted) => {
      map.setFilter(spec)
      map.setMarks(visited, wanted)
    },
    onError: (e) => log.warn('map', 'visited and wanted places could not be turned into rows', { error: String(e) }),
  })
  const stop = watch(
    [() => filters.filters, () => marks.visitedIds, () => marks.wantedIds, src.layers, src.near, src.searchRows, src.places],
    ([f, visitedIds, wantedIds, layers, near, searchRows]) => {
      map.setLayers(layers)
      void feed.update({ filters: f, layers, visitedIds, wantedIds, near, searchRows })
    },
    { immediate: true },
  )
  onScopeDispose(stop)
  return { stop }
}
