// The map screen's wiring (ux.md S-03): the stores that own state go in, the BrowseSource the sheets read comes out,
// and the buttons, pills and Places near field are turned into store calls, layer pushes and map moves. The rules are
// elsewhere (core, lib/list); this only connects them. Kept out of the page so the page is markup.
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import { LAYER } from '@rocks/core/nav'
import type { Box } from '@rocks/core/ports'
import { placeFilterFor } from '@rocks/core/filters'
import type { LatLon, LatLonBounds } from '@rocks/core/geo'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { useConnectivityStore } from '~/stores/connectivity'
import { useFiltersStore } from '~/stores/filters'
import { useLocationStore } from '~/stores/location'
import { useMarksStore } from '~/stores/marks'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import { useBrowseStore } from './browse'
import type { MapCommands } from './browse'
import { useDataAccess } from './dataAccess'
import { LocateFlow } from './locateFlow'
import { locateChip, locateState } from './locate'
import { countShown } from './query'
import { createBrowseSource } from './sources'
import { useNear } from './useNear'
import { moveForWishlist } from './view'
import type { ViewMove } from './view'

/** What the page needs of the map component (its exposed methods). */
export interface MapHandle {
  flyTo(point: [number, number], minZoom: number): void
  fit(bounds: LatLonBounds, o: { padding: number; maxZoom?: number }): void
  zoomBy?(delta: 1 | -1): void
}

export interface MapMoveEvent {
  centre: [number, number]
  zoom: number
  box: Box
}

/** The in-view count follows the map this long after it stops. */
const COUNT_FOLLOW_MS = 250

export function useMapScreen(map: Ref<MapHandle | null>) {
  const { clock, log } = useServices()
  const ui = useUiStore()
  const filters = useFiltersStore()
  const marks = useMarksStore()
  const settings = useSettingsStore()
  const location = useLocationStore()
  const connectivity = useConnectivityStore()
  const browse = useBrowseStore()
  const data = useDataAccess()
  const { config } = useServices()

  const view = shallowRef<MapMoveEvent | null>(null)

  function applyMove(m: ViewMove): void {
    const h = map.value
    if (h === null) return
    if (m.kind === 'fly') h.flyTo([m.point[0], m.point[1]], m.minZoom)
    else h.fit(m.bounds, { padding: m.padding, maxZoom: m.maxZoom })
  }
  const commands: MapCommands = {
    flyTo: (point: LatLon, minZoom) => applyMove({ kind: 'fly', point, minZoom }),
    fit: (bounds, o) => applyMove({ kind: 'fit', bounds, padding: o.padding, maxZoom: o.maxZoom }),
    zoomBy: (delta) => map.value?.zoomBy?.(delta),
  }

  const position = computed<LatLon | null>(() => (location.fix === null ? null : [location.fix.lat, location.fix.lon]))
  browse.attach(
    createBrowseSource({
      data,
      layers: () => data.places()?.info.layers ?? [],
      units: () => settings.units,
      position: () => position.value,
      view: () => ({ box: view.value?.box ?? null, centre: view.value?.centre ?? null }),
      visited: () => marks.visited,
      wanted: () => marks.wanted,
      online: () => connectivity.online,
      map: commands,
      siteUrl: () => config.websiteUrl,
    }),
  )
  onBeforeUnmount(() => browse.attach(null))

  // ---- Locate and My location -------------------------------------------------------------------------------

  const locateFlow = new LocateFlow(
    {
      state: () => ({ permission: location.permission, status: location.status, fix: location.fix, follow: location.follow }),
      refreshPermission: () => location.refreshPermission(),
      request: () => location.request(),
      start: () => location.start(),
      setFollow: (on) => location.setFollow(on),
    },
    {
      explain: async () =>
        (await ui.confirm({ title: t('loc.explain_title'), body: t('loc.explain_body'), confirmLabel: t('loc.explain_allow'), cancelLabel: t('loc.explain_later') })) === 'confirm',
      denied: async () => {
        await ui.confirm({ title: t('loc.denied_title'), body: t('loc.denied_body'), confirmLabel: t('common.ok'), cancelLabel: t('common.close') })
      },
      offNote: () => void ui.toast(t('loc.off_body')),
    },
    (fix, minZoom) => commands.flyTo([fix.lat, fix.lon], minZoom),
    () => (location.fix === null ? null : { lat: location.fix.lat, lon: location.fix.lon }),
  )
  const locateInput = computed(() => ({ permission: location.permission, status: location.status, fix: location.fix, follow: location.follow }))
  const locate = computed(() => locateState(locateInput.value))
  const chip = computed(() => locateChip(locateInput.value))

  // ---- Places near ---------------------------------------------------------------------------------------------

  const near = useNear({ ensureLocation: () => locateFlow.ensure(), onMove: applyMove })

  // ---- the numbers on the buttons ----------------------------------------------------------------------------

  const listCount = ref<number | null>(null)
  let counting = 0
  let cancelCount: (() => void) | null = null
  async function recount(): Promise<void> {
    const store = data.places()
    const v = view.value
    if (store === null || v === null) return
    const mine = ++counting
    try {
      const source = browse.source
      const n =
        filters.filters.wantedOnly || filters.hasNear
          ? await countShown(store, {
              filters: filters.filters, layers: source?.layers() ?? [], visited: new Set(source?.visited().keys()), wanted: source?.wanted() ?? new Set(),
              near: filters.nearArea(settings.units, position.value), box: null, text: '', scope: 'shown',
            })
          : await store.countBox(v.box, placeFilterFor(filters.filters, store.info.layers))
      if (mine === counting) listCount.value = n
    } catch (e) {
      log.warn('map', 'the number of places in view could not be counted', { error: String(e) })
    }
  }
  watch(
    () => [view.value, filters.filters, data.places(), marks.revision, data.dataVersion()] as const,
    () => {
      cancelCount?.()
      cancelCount = clock.after(COUNT_FOLLOW_MS, () => void recount())
    },
  )
  onBeforeUnmount(() => {
    counting++
    cancelCount?.()
  })

  // Want to visit only turned on fits the map to the list (S-05): the list is read once, then the map moves.
  watch(
    () => filters.filters.wantedOnly,
    async (on) => {
      const store = data.places()
      if (!on || store === null) return
      const ids = [...marks.wanted.keys()]
      if (ids.length === 0) return
      const rows = await store.byIds(ids)
      const m = moveForWishlist(rows)
      if (m !== null) applyMove(m)
    },
  )

  // ---- what the buttons do ---------------------------------------------------------------------------------------

  const open = (kind: string): void => ui.openLayer(kind)
  function onMapMove(m: MapMoveEvent): void {
    view.value = m
  }
  /** A tap on empty map closes the card if one is open (S-03). */
  function onEmptyTap(): void {
    if (ui.has(LAYER.CARD)) ui.closeLayer(LAYER.CARD)
  }
  function offlineInfo(): void {
    void ui.confirm({ title: t('map.offline_title'), body: t('map.offline_body'), confirmLabel: t('map.offline_ok'), cancelLabel: t('map.offline_ok') })
  }

  return {
    filters, near, locate, chip, listCount,
    offline: computed(() => connectivity.showOffline),
    openMenu: () => open(LAYER.MENU),
    openFilters: () => open(LAYER.FILTERS),
    openList: () => open(LAYER.LIST),
    zoomIn: () => commands.zoomBy?.(1),
    zoomOut: () => commands.zoomBy?.(-1),
    onLocate: () => void locateFlow.tap(),
    onMapMove, onEmptyTap, offlineInfo,
    clearSearch: () => filters.setSearch(''),
    start: async () => {
      await filters.load()
      near.showRestored()
    },
  }
}
