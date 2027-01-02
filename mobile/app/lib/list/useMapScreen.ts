// The map screen's wiring (ux.md S-03): the stores that own state go in, the BrowseSource the sheets read comes out,
// and the buttons, pills and Places near field are turned into store calls, layer pushes and map moves. The rules are
// elsewhere (core, lib/list); this only connects them. Kept out of the page so the page is markup.
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { LAYER } from '@rocks/core/nav'
import type { Box } from '@rocks/core/ports'
import { createShownContext, isShown, parseSearch, placeFilterFor } from '@rocks/core/filters'
import { proposalPlaceId } from '@rocks/core/proposals'
import type { LatLon } from '@rocks/core/geo'
import { t } from '@rocks/core/text'
import { useAlertsChrome } from '~/composables/useAlertsChrome'
import { useServices } from '~/composables/useServices'
import { COUNTRY_VIEW, outsideMapArea, outsidePlacesArea } from '~/lib/map/rules'
import { useMapFeed } from '~/lib/map/useMapFeed'
import { nearestPlaceNamer } from '~/lib/position/nearestPlace'
import { steadyPosition } from '~/lib/position/steady'
import { useAdHoldsStore } from '~/stores/ads'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useFiltersStore } from '~/stores/filters'
import { useLocationStore } from '~/stores/location'
import { selectedPin, useMapStore } from '~/stores/map'
import { useMarksStore } from '~/stores/marks'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import { useBrowseStore } from './browse'
import type { MapCommands } from './browse'
import { useDataAccess } from './dataAccess'
import { awayLong, movedOn } from './freshStart'
import type { LastUse } from './freshStart'
import { LocateFlow } from './locateFlow'
import { locateChip, locateState } from './locate'
import { searchAll } from './exhaust'
import { countInView } from './query'
import { useArrivals } from './useArrivals'
import { useNear } from './useNear'
import { moveForWishlist } from './view'
import type { ViewMove } from './view'

export interface MapMoveEvent {
  centre: [number, number]
  zoom: number
  box: Box
}

/** The in-view count follows the map this long after it stops. */
const COUNT_FOLLOW_MS = 250
/** A position older than this does not say where the person is when they open the app. */
const OLD_FIX_MS = 120_000
/** The "Which place?" sheet shows this many rows (ux.md D-UX-18); the map gives up to 20. */
const CHOOSER_ROWS = 8

export function useMapScreen() {
  const { clock, log, config, haptics, appLife } = useServices()
  const ui = useUiStore()
  const adHolds = useAdHoldsStore()
  const filters = useFiltersStore()
  const marks = useMarksStore()
  const settings = useSettingsStore()
  const location = useLocationStore()
  const connectivity = useConnectivityStore()
  const browse = useBrowseStore()
  const data = useDataAccess()
  const dataStore = useDataStore()
  const mapStore = useMapStore()
  const alertsChrome = useAlertsChrome()

  /** What the map reports (MapView writes it to the map store as it moves). */
  const view = computed<MapMoveEvent | null>(() => mapStore.view)

  // The map is moved through the map store, which reaches whichever MapView is mounted.
  function applyMove(m: ViewMove): void {
    if (m.kind === 'fly') mapStore.flyTo(m.point, m.minZoom)
    else mapStore.fit(m.bounds, { padding: m.padding, maxZoom: m.maxZoom })
  }
  const commands: MapCommands = mapStore.commands

  // Held until the person has moved a few paces, so that nothing is looked up again at every position (lib/position/steady.ts).
  const position = shallowRef<LatLon | null>(null)
  watch(
    () => location.fix,
    (f) => {
      const held = steadyPosition(position.value, f === null ? null : [f.lat, f.lon])
      if (held !== position.value) position.value = held
    },
    { immediate: true },
  )
  // The emulator's position beacon names the nearest place: an id and a distance, read in the background (REQ-06).
  // A release build has no beacons, so it has no reason to read the nearest place at all.
  if (config.build !== 'release') {
    location.setNearest(
      nearestPlaceNamer(
        () => data.places(),
        (e) => log.warn('map', 'the nearest place to the position could not be read', { error: String(e) }),
      ),
    )
  }

  // ---- what the map is told ---------------------------------------------------------------------------------

  // Typed words give the rows the map keeps (the pins of the found places; the filters still apply on top).
  const searchRows = shallowRef<readonly number[] | null>(null)
  let searching = 0
  watch(
    [() => filters.searchText, () => data.places(), () => data.dataVersion()] as const,
    async ([text, store]) => {
      const mine = ++searching
      if (store === null || parseSearch(text) === null) {
        searchRows.value = null
        return
      }
      try {
        // Every match, not the first 5,000 (the store cuts one answer there): the map draws all of them, as the website does.
        const found = await searchAll(store, { text, scope: 'everything' })
        if (mine === searching) searchRows.value = found
      } catch (e) {
        log.warn('map', 'the typed words could not be searched for the map', { error: String(e) })
        if (mine === searching) searchRows.value = null
      }
    },
    { immediate: true },
  )
  useMapFeed({
    places: () => data.places(),
    layers: () => dataStore.layers,
    near: () => filters.nearArea(settings.units, position.value),
    searchRows: () => searchRows.value,
  })
  watch(
    () => data.places(),
    (store) => mapStore.setNamesFor(store === null ? null : (rows) => store.namesForNumbers(rows)),
    { immediate: true },
  )

  // The place whose card is open is drawn larger, on top, even when the filters hide it.
  const openCardId = computed(() => ui.layers.find((l) => l.kind === LAYER.CARD)?.key ?? null)
  let selecting = 0
  watch(
    [openCardId, () => data.places()] as const,
    async ([id, store]) => {
      const mine = ++selecting
      if (id === null || store === null) {
        mapStore.setSelected(null)
        return
      }
      try {
        const row = await store.byId(id)
        if (mine !== selecting) return
        mapStore.setSelected(row === null ? null : selectedPin(row))
        if (row !== null) arrivals.opened(row)
        // The card covers the lower part of the screen: the pin must show above it (D-UX-27).
        if (row !== null) mapStore.reveal([row.lat5 / 1e5, row.lon5 / 1e5])
      } catch {
        if (mine === selecting) mapStore.setSelected(null)
      }
    },
    { immediate: true },
  )

  /** One pin tapped: its card. */
  async function onSelect(row: number): Promise<void> {
    const store = data.places()
    if (store === null) return
    try {
      const place = await store.byNumber(row)
      if (place !== null) ui.openLayer(LAYER.CARD, { key: place.id, props: { placeId: place.id } })
    } catch (e) {
      log.warn('map', 'the tapped place could not be read', { error: String(e) })
    }
  }
  /** One of the person's own places (a square pin) tapped: its own card (new-places.md 2.6, MyPlaceCard). */
  function onSelectOwn(clientId: string): void {
    const placeId = proposalPlaceId(clientId)
    ui.openLayer(LAYER.CARD, { key: placeId, props: { placeId } })
  }
  /** Pins overlapping under the tap: the chooser, with the places in the order the map gave them (nearest first). */
  async function onChoose(rows: number[]): Promise<void> {
    const store = data.places()
    if (store === null) return
    try {
      const wanted = rows.slice(0, CHOOSER_ROWS)
      const found = new Map((await store.byNumbers(wanted)).map((p) => [p.n, p.id]))
      const ids = wanted.flatMap((n) => (found.has(n) ? [found.get(n) as string] : []))
      if (ids.length === 1) ui.openLayer(LAYER.CARD, { key: ids[0], props: { placeId: ids[0] } })
      else if (ids.length > 1) ui.openLayer(LAYER.CHOOSER, { props: { placeIds: ids } })
    } catch (e) {
      log.warn('map', 'the places under the tap could not be read', { error: String(e) })
    }
  }

  // ---- a place reached while exploring: its card opens by itself (S-03 "At a place") ----------------------------

  // Exploring shows where the person is: a permission given to it is the map's too, so the map follows from here on.
  watch(alertsChrome.exploring, (on) => on && !location.watching && void location.startIfAllowed(), { immediate: true })
  const onScreen = ref(typeof document === 'undefined' || document.visibilityState !== 'hidden')
  const seen = (): void => void (onScreen.value = document.visibilityState !== 'hidden')
  document.addEventListener('visibilitychange', seen)
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', seen))
  const placeFilter = computed(() => placeFilterFor(filters.filters, dataStore.layers))
  const shownNow = computed(() => createShownContext(filters.filters, dataStore.layers, marks.visitedIds, marks.wantedIds, filters.nearArea(settings.units, position.value)))
  const inView = (p: { lat5: number; lon5: number }): boolean => {
    const b = view.value?.box
    return b !== undefined && p.lat5 >= b.la0 && p.lat5 <= b.la1 && p.lon5 >= b.lo0 && p.lon5 <= b.lo1
  }
  const arrivals = useArrivals({
    exploring: () => alertsChrome.exploring.value,
    clear: () => ui.depth === 0 && onScreen.value,
    fix: () => location.fix,
    places: () => data.places(),
    filter: () => placeFilter.value,
    wanted: (p) => !marks.visited.has(p.id) && isShown(p, shownNow.value) && inView(p),
    open: (id) => {
      haptics.buzz('success')
      ui.openLayer(LAYER.CARD, { key: id, props: { placeId: id } })
    },
    failed: (e) => log.warn('map', 'the places round the position could not be read', { error: e instanceof Error ? e.name : 'error' }),
  })

  // ---- Locate and My location -------------------------------------------------------------------------------

  /** The whole country, as at the first start. */
  function showCountry(): void {
    const [[minLat, minLon], [maxLat, maxLon]] = COUNTRY_VIEW.bounds
    applyMove({ kind: 'fit', bounds: { minLat, minLon, maxLat, maxLon }, padding: COUNTRY_VIEW.padding })
  }
  /**
   * The person is outside the map's area (ux.md S-04): the map is not sent towards them, it shows the whole country,
   * and a note says where the places are (once while it is still showing).
   */
  function farAway(): void {
    const text = t('loc.far')
    if (ui.currentToast?.text !== text) ui.toast(text)
    showCountry()
  }
  const farFix = (): boolean => location.fix !== null && outsideMapArea(location.fix.lat, location.fix.lon)

  const locateFlow = new LocateFlow(
    {
      state: () => ({ permission: location.permission, status: location.status, fix: location.fix, follow: location.follow }),
      refreshPermission: () => location.refreshPermission(),
      request: () => location.request(),
      asksPlainly: () => location.asksPlainly(),
      start: () => location.start(),
      setFollow: (on) => location.setFollow(on),
    },
    {
      explain: async () => {
        // a permission explanation shows no advertisement (ux.md S-25, I-21)
        const release = adHolds.hold()
        try {
          return (await ui.confirm({ title: t('loc.explain_title'), body: t('loc.explain_body'), confirmLabel: t('loc.explain_allow'), cancelLabel: t('loc.explain_later') })) === 'confirm'
        } finally {
          release()
        }
      },
      denied: async () => {
        await ui.confirm({ title: t('loc.denied_title'), body: t('loc.denied_body'), confirmLabel: t('common.ok'), cancelLabel: t('common.close') })
      },
      offNote: () => void ui.toast(t('loc.off_body')),
      approximate: () => {
        const text = t('loc.approx_banner')
        if (ui.currentToast?.text !== text) ui.toast(text)
      },
      far: () => farAway(),
    },
    (fix, zoom) => commands.flyTo([fix.lat, fix.lon], zoom, true),
    () => (location.fix === null ? null : { lat: location.fix.lat, lon: location.fix.lon }),
    // The start leaves the map alone when the person is already looking at something (I-26), a searched town included:
    // the pins are held to its circle, and round the person there would be none.
    () => mapStore.movedByHand || mapStore.placeOpened || ui.depth > 0 || filters.searchText !== '' || filters.filters.near.mode === 'place',
  )
  // A start with location already allowed: the first fix brings the map to the person once (I-26).
  watch(() => location.watchedFromStart, (on) => on && locateFlow.armStart(), { immediate: true })
  // After the map has been told of the fix (MapView's watcher runs first), so the move to it is held to the coarse
  // tiles (I-18).
  // Not before the filters are read and an old search is forgotten: whether the map may move to the person hangs on both
  // (`start` below calls it again).
  function fixArrived(): void {
    if (!filters.loaded) return
    // A phone may first give the position it remembers, from wherever it was last: only a tap takes that.
    if (!locateFlow.awaitingFix && location.fix !== null && clock.now() - location.fix.atMs > OLD_FIX_MS) return
    checkMoved()
    locateFlow.onFix()
  }
  watch(() => location.fix, fixArrived, { flush: 'post' })

  // ---- coming back after a while: no old search, and the map on the person (I-86) --------------------------------

  /** The use before this one, until the first position says whether the person has moved on since. */
  let before: { last: LastUse; opened: number } | null = null
  function startAfresh(): void {
    before = null
    filters.forgetSearch()
    near.text.value = ''
    mapStore.startAfresh()
    if (location.watching) locateFlow.armReturn()
  }
  /** Only the map, the list and the filters start afresh. An open place or form is something the person was doing. */
  const idle = (): boolean => ui.layers.every((l) => l.kind === LAYER.LIST || l.kind === LAYER.FILTERS)
  function checkMoved(): void {
    const f = location.fix
    if (before === null || f === null) return
    const { last, opened } = before
    before = null
    const n = filters.filters.near
    const searching = n.mode === 'place' || filters.searchText !== ''
    if (searching && idle() && movedOn(last, opened, [f.lat, f.lon], n.mode === 'place' ? (n.ll ?? null) : null)) startAfresh()
  }
  let away: LastUse | null = null
  onBeforeUnmount(
    appLife.onBackground(() => {
      const f = location.fix
      away = f === null ? { at: clock.now() } : { at: clock.now(), ll: [f.lat, f.lon] }
      filters.noteUse(f === null ? null : [f.lat, f.lon])
    }),
  )
  onBeforeUnmount(
    appLife.onForeground(() => {
      const opened = clock.now()
      const last = away
      away = null
      if (last === null || !idle()) return
      if (!awayLong(last, opened)) {
        before = { last, opened }
        return
      }
      for (const l of [...ui.layers]) ui.closeLayer(l.kind)
      startAfresh()
    }),
  )
  const locateInput = computed(() => ({ permission: location.permission, status: location.status, fix: location.fix, follow: location.follow }))
  const locate = computed(() => locateState(locateInput.value))
  const chip = computed(() => locateChip(locateInput.value))

  // ---- Places near ---------------------------------------------------------------------------------------------

  const near = useNear({ ensureLocation: () => locateFlow.ensure(), onMove: applyMove, stopFollowing: () => location.setFollow(false), farAway })

  // ---- the offer of alerts after Locate ----------------------------------------------------------------------

  // The one-time card offering alerts comes when the tap has finished (I-27): a tap that waits for the first position
  // is finished by it. A person outside the map's area is not offered alerts (S-04); a later tap inside it may be.
  let offerOnFix = false
  function offerIfNear(): void {
    if (!farFix()) alertsChrome.locateUsed?.()
  }
  function locateTapped(): void {
    if (locateFlow.awaitingFix) offerOnFix = true
    else offerIfNear()
  }
  watch(
    () => location.fix,
    (f) => {
      if (!offerOnFix || f === null) return
      offerOnFix = false
      offerIfNear()
    },
    { flush: 'post' },
  )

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
      const n = await countInView(store, {
        filters: filters.filters, layers: source?.layers() ?? [], visited: new Set(source?.visited().keys()), wanted: source?.wanted() ?? new Set(),
        near: filters.nearArea(settings.units, position.value), box: v.box, text: filters.searchText, scope: 'shown',
      })
      if (mine === counting) listCount.value = n
    } catch (e) {
      log.warn('map', 'the number of places in view could not be counted', { error: String(e) })
    }
  }
  watch(
    () => [view.value, filters.filters, filters.searchText, data.places(), marks.revision, data.dataVersion()] as const,
    () => {
      cancelCount?.()
      cancelCount = clock.after(COUNT_FOLLOW_MS, () => void recount())
    },
  )
  onBeforeUnmount(() => {
    counting++
    cancelCount?.()
  })

  // Want to visit only and Visited only turned on fit the map to the list (S-05): it is read once, then the map moves.
  watch(
    () => (filters.filters.wantedOnly ? 'wanted' : filters.filters.visitedOnly ? 'visited' : null),
    async (which) => {
      const store = data.places()
      if (which === null || store === null) return
      const ids = [...marks[which].keys()]
      if (ids.length === 0) return
      const rows = await store.byIds(ids)
      const m = moveForWishlist(rows)
      if (m !== null) applyMove(m)
    },
  )

  // ---- what the buttons do ---------------------------------------------------------------------------------------

  const open = (kind: string): void => ui.openLayer(kind)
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
    zoomIn: () => mapStore.zoomIn(),
    zoomOut: () => mapStore.zoomOut(),
    // When the tap has finished (its explainer and question too), the one-time card offering alerts may show (I-27).
    onLocate: () => void locateFlow.tap().then(locateTapped),
    // The view's centre is outside the places' area: an empty view there says where they are, with a button (S-03).
    farView: computed(() => {
      const c = view.value?.centre
      return c !== undefined && outsidePlacesArea(c[0], c[1])
    }),
    showPlaces: showCountry,
    onSelect, onSelectOwn, onChoose, onEmptyTap, offlineInfo,
    busy: computed(() => mapStore.busy),
    overviewNotice: computed(() => mapStore.overviewNotice),
    dismissOverview: () => {
      mapStore.overviewNotice = false
    },
    clearSearch: () => filters.setSearch(''),
    start: async () => {
      // Read once, by start-up. Reading again whenever the map screen is shown would put back what was stored and wipe
      // what was chosen since (Want to visit only from Your places, My location as the start point).
      if (!filters.loaded) await filters.load()
      before = filters.takeLastUse() ?? before
      near.showRestored()
      fixArrived()
    },
  }
}
