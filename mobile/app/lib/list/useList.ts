// The list's own state while its sheet is open (ux.md S-07): it asks the places store for the current mode, follows the
// filters, the search and the map after they settle, and keeps the previous rows showing while a newer answer is on
// its way. The rules are in model.ts, query.ts and view.ts; this is the timing and the wiring. The list is not
// drawn while the sheet is closed, because nothing here runs until the sheet is mounted (BUG-028).
import { computed, inject, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { ownListPlaces } from '~/lib/places/rows'
import { useMyPlacesStore } from '~/stores/myPlaces'
import { parseSearch } from '@rocks/core/filters'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { useFiltersStore } from '~/stores/filters'
import { useBrowseStore } from './browse'
import type { BrowseSource } from './browse'
import { buildListModel, countLine, emptyText, hiddenMoreText, partialText } from './model'
import type { ListPlace } from './model'
import { readExtras, runListQuery } from './query'
import type { ListQuery, ListResult, RowExtra } from './query'
import { moveForSearch } from './view'
import type { ViewMove } from './view'

/** The list follows map moves this long after they end (ux.md S-07, WEB-054). */
export const VIEW_FOLLOW_MS = 250
/** Grey bars replace a list that is still loading only after this long. */
export const SLOW_MS = 300

export type ListStatus = 'loading' | 'ready' | 'error'

export function useList(o: { onMove: (m: ViewMove) => void }) {
  const { clock, log } = useServices()
  const browse = useBrowseStore()
  const filters = useFiltersStore()
  const myPlaces = useMyPlacesStore()
  void myPlaces.bind(inject(ACCOUNT_ACCESS_KEY, null))

  const status = ref<ListStatus>('loading')
  const slow = ref(false)
  const result = shallowRef<ListResult | null>(null)
  const extras = shallowRef<ReadonlyMap<number, RowExtra>>(new Map())
  const extraCache = new Map<number, RowExtra>()
  const viewSnap = shallowRef<{ key: string; view: ReturnType<BrowseSource['view']> } | null>(null)
  let seq = 0
  let cancelSlow: (() => void) | null = null
  let cancelView: (() => void) | null = null
  /** The search text whose map move has been made, so a map move or a filter change does not move the map again. */
  let movedFor = ''

  const source = computed(() => browse.source)

  // The map's view, followed 250 ms after it stops moving.
  watch(
    () => {
      const v = source.value?.view()
      return v === undefined ? '' : JSON.stringify(v)
    },
    () => {
      const s = source.value
      if (s === null) return
      const view = s.view()
      const key = JSON.stringify(view)
      cancelView?.()
      if (viewSnap.value === null) {
        viewSnap.value = { key, view }
        return
      }
      cancelView = clock.after(VIEW_FOLLOW_MS, () => {
        viewSnap.value = { key, view }
      })
    },
    { immediate: true },
  )

  const query = computed<ListQuery | null>(() => {
    const s = source.value
    if (s === null || viewSnap.value === null) return null
    const units = s.units()
    return {
      filters: filters.filters,
      layers: s.layers(),
      visited: new Set(s.visited().keys()),
      wanted: s.wanted(),
      near: filters.nearArea(units, s.position()),
      box: viewSnap.value.view.box,
      text: filters.searchText,
      scope: filters.searchScope,
      withProgress: true,
    }
  })

  async function refresh(): Promise<void> {
    const s = source.value
    const q = query.value
    const store = s?.places() ?? null
    if (s === null || q === null || store === null) {
      status.value = 'loading'
      return
    }
    const mine = ++seq
    if (result.value === null) status.value = 'loading'
    cancelSlow?.()
    slow.value = false
    cancelSlow = clock.after(SLOW_MS, () => {
      if (mine === seq) slow.value = true
    })
    try {
      const r = await runListQuery(store, q)
      if (mine !== seq) return
      result.value = r
      status.value = 'ready'
      slow.value = false
      cancelSlow?.()
      if (r.hasSearch && q.text !== movedFor) {
        movedFor = q.text
        const m = moveForSearch(q.text, r.places)
        if (m !== null) o.onMove(m)
      } else if (!r.hasSearch) {
        movedFor = ''
      }
    } catch (e) {
      if (mine !== seq) return
      log.warn('list', 'the list could not be read', { error: String(e) })
      status.value = 'error'
      slow.value = false
      cancelSlow?.()
    }
  }

  watch([query, () => source.value?.places(), () => source.value?.dataVersion()], () => void refresh(), { immediate: true })

  const model = computed(() => {
    const r = result.value
    const s = source.value
    if (r === null || s === null) return null
    const places: ListPlace[] = r.places.map((p) => {
      const x = extras.value.get(p.n)
      return x === undefined ? p : { ...p, artist: x.artist, author: x.author, count: x.count }
    })
    const view = viewSnap.value?.view
    const units = s.units()
    const near = filters.nearArea(units, s.position())
    // the person's own places not yet on the map for everyone, merged in by distance in view and near modes (S-07)
    if (r.mode === 'view' && view?.box) places.push(...ownListPlaces(myPlaces.rows, s.layers(), { box: view.box }))
    else if (r.mode === 'near' && near !== null) places.push(...ownListPlaces(myPlaces.rows, s.layers(), { near }))
    return buildListModel({
      places,
      mode: { alert: r.mode === 'alert', wantedOnly: filters.filters.wantedOnly, visitedOnly: filters.filters.visitedOnly, hasSearch: r.hasSearch, hasNear: r.hasNear },
      context: { layers: s.layers(), visited: s.visited(), wanted: s.wanted(), units },
      layerOn: (key) => {
        const layer = s.layers().find((l) => l.key === key)
        return layer === undefined ? true : filters.layerOn(layer)
      },
      centre: view?.centre ?? undefined,
      near: near?.centre,
    })
  })

  const nearName = computed(() => {
    const near = filters.filters.near
    return near.mode === 'me' ? t('near.yours') : (near.placeLabel ?? '')
  })
  /** The count line: the first `count_*` key that fits the mode. */
  const line = computed(() => {
    const r = result.value
    const s = source.value
    if (r === null || s === null) return ''
    return countLine({ mode: r.mode, n: r.total, hasNear: r.hasNear, stepIndex: filters.filters.near.stepIndex, units: s.units(), nearName: nearName.value })
  })
  const empty = computed(() => {
    const r = result.value
    if (r === null || r.places.length > 0) return ''
    return emptyText(r.mode, r.hasNear)
  })
  const hiddenMore = computed(() => {
    const r = result.value
    return r === null || r.mode !== 'search' ? '' : hiddenMoreText(r.hiddenMore)
  })
  const partial = computed(() => (result.value === null ? '' : partialText(result.value)))
  const hasSearch = computed(() => parseSearch(filters.searchText) !== null)

  /** Reads the artist of the rows being drawn (the places row does not carry it) and redraws them with it. */
  async function wantExtras(ns: readonly number[]): Promise<void> {
    const store = source.value?.places()
    if (!store) return
    const fresh = ns.filter((n) => !extraCache.has(n))
    if (fresh.length === 0) return
    await readExtras(store, fresh.map((n) => ({ n })), extraCache)
    extras.value = new Map(extraCache)
  }

  onBeforeUnmount(() => {
    seq++
    cancelSlow?.()
    cancelView?.()
  })

  return { status, slow, result, model, line, empty, hiddenMore, partial, hasSearch, refresh, wantExtras, nearName }
}
