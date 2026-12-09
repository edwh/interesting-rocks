// What the Layers and filters sheet shows for the layers and the footer (ux.md S-05).
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { Filters } from '@rocks/core/filters'
import { isLayerOn } from '@rocks/core/filters'
import type { LayerRow } from '@rocks/core/ports'
import type { LayerItem } from '~/components/filters/LayerRow.vue'
import { useServices } from '~/composables/useServices'
import { useFiltersStore } from '~/stores/filters'
import { useBrowseStore } from './browse'
import { countShown } from './query'

/** The footer's count follows the filters 150 ms after the last change (ux.md S-05). */
export const COUNT_DEBOUNCE_MS = 150

/**
 * Layers as rows: their own words, colour and glyph, how many places and how many are visited, and whether they are on.
 * A layer's count is what the filters would show for it: its highlights (tier 1) while Highlights only is on (WEB-011).
 */
export function layerItems(layers: readonly LayerRow[], f: Filters, visitedByLayer: ReadonlyMap<string, number>): LayerItem[] {
  return layers.map((l) => ({
    idx: l.idx, key: l.key, name: l.name, description: l.description, family: l.family, defaultOn: l.defaultOn,
    icon: l.icon, color: l.color, ink: l.ink, total: f.highlightsOnly ? l.tier1Count : l.placeCount, done: visitedByLayer.get(l.key) ?? 0, on: isLayerOn(f, l),
  }))
}

/** The number of places the filters show, asked of the database once the filters have stopped changing; null while it is counted. */
export function useShownCount() {
  const { clock, log } = useServices()
  const browse = useBrowseStore()
  const filters = useFiltersStore()
  const count = ref<number | null>(null)
  const failed = shallowRef(false)
  let seq = 0
  let cancel: (() => void) | null = null

  async function ask(): Promise<void> {
    const s = browse.source
    const store = s?.places() ?? null
    if (s === null || store === null) return
    const mine = ++seq
    try {
      const n = await countShown(store, {
        filters: filters.filters, layers: s.layers(), visited: new Set(s.visited().keys()), wanted: s.wanted(),
        near: filters.nearArea(s.units(), s.position()), box: null, text: '', scope: 'shown',
      })
      if (mine === seq) {
        count.value = n
        failed.value = false
      }
    } catch (e) {
      log.warn('filters', 'the count of shown places failed', { error: String(e) })
      if (mine === seq) failed.value = true
    }
  }

  watch(
    () => {
      const s = browse.source
      return [filters.filters, s?.places(), s?.layers(), s?.visited(), s?.wanted(), s?.dataVersion(), s?.position()] as const
    },
    () => {
      cancel?.()
      cancel = null
      if (count.value === null) void ask()
      else cancel = clock.after(COUNT_DEBOUNCE_MS, () => void ask())
    },
    { immediate: true },
  )
  onBeforeUnmount(() => {
    seq++
    cancel?.()
  })
  return { count, failed }
}
