// The filter state of REQ-04 (architecture.md 5.2): what the map and the list show. Thin: the rules are in
// @rocks/core/filters; this holds the state, writes it through Prefs and keeps what is never stored (the search
// text, want to visit only, my location) out of what is written.
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@rocks/core/text'
import {
  clampStepIndex,
  defaultFilters,
  filterBadge,
  forStorage,
  groupSummary,
  isLayerOn,
  layerSummary,
  readFilters,
  resetFilters,
  setAllLayers,
  setLayerOn,
  stepRadiusM,
} from '@rocks/core/filters'
import type { FilterLayer, Filters, GroupCode, LayerGroup, NearArea } from '@rocks/core/filters'
import type { AccessKey } from '@rocks/core/places'
import type { DistanceUnit, LatLon } from '@rocks/core/geo'
import { useServices } from '~/composables/useServices'
import { awayLong, LAST_USE_KEY, readLastUse } from '~/lib/list/freshStart'
import type { LastUse } from '~/lib/list/freshStart'
import { useUiStore } from './ui'

export const FILTERS_KEY = 'ir.filters.v1'
/** Which layer groups are folded open in the sheet, remembered per group (openFams, WEB-012). */
export const GROUPS_KEY = 'ir.filters.open.v1'

export type SearchScope = 'shown' | 'everything'

/** A start point chosen by name: a searched town or postcode (`ll`), or a place of the map (`placeId`). */
export interface NearPlace {
  label: string
  ll?: LatLon
  placeId?: string
}

export const useFiltersStore = defineStore('filters', () => {
  const { prefs, clock } = useServices()
  const ui = useUiStore()

  const filters = ref<Filters>(defaultFilters())
  const loaded = ref(false)
  /** What was typed in the list's search box. Never stored (D-UX-24). */
  const searchText = ref('')
  const searchScope = ref<SearchScope>('shown')
  /** Groups the person folded shut. An absent group is open. */
  const groupOpen = ref<Record<string, boolean>>({})
  /** The Undo toast of a layer turned off from the list, so any other layer change can take it away (D-UX-23). */
  let pendingUndo: number | null = null
  let writing: Promise<void> = Promise.resolve()

  const badge = computed(() => filterBadge(filters.value))
  const hasNear = computed(() => filters.value.near.mode !== 'off')

  function queue(job: () => Promise<void>): void {
    writing = writing.then(job).catch(() => {
      // A failed write loses the memory of one choice, never the choice itself.
    })
  }

  function save(): void {
    const snapshot = forStorage(filters.value)
    queue(() => prefs.set(FILTERS_KEY, snapshot))
  }

  /** Resolves when every write started so far has finished. For the tests and for a clean exit. */
  function settled(): Promise<void> {
    return writing
  }

  /** The use of the app before this one, when it was not so long ago that the search was forgotten at once (I-86). */
  let before: { last: LastUse; opened: number } | null = null
  /** Gives it once: the map screen asks, and judges by the first position whether the person has moved on. */
  function takeLastUse(): { last: LastUse; opened: number } | null {
    const b = before
    before = null
    return b
  }
  function noteUse(ll: LatLon | null): void {
    void prefs.set(LAST_USE_KEY, ll === null ? { at: clock.now() } : { at: clock.now(), ll: [ll[0], ll[1]] }).catch(() => undefined)
  }

  async function load(): Promise<void> {
    const last = readLastUse(await prefs.get<unknown>(LAST_USE_KEY, null).catch(() => null))
    const opened = clock.now()
    const stored = readFilters(await prefs.get<unknown>(FILTERS_KEY, null))
    // Opened again after hours: the town searched for then is not what is wanted now, and must not be seen even for a moment.
    if (awayLong(last, opened) && stored.near.mode !== 'off') change({ ...stored, near: { mode: 'off', stepIndex: stored.near.stepIndex } })
    else filters.value = stored
    before = last === null || awayLong(last, opened) ? null : { last, opened }
    noteUse(null)
    const open = await prefs.get<unknown>(GROUPS_KEY, null)
    const next: Record<string, boolean> = {}
    if (typeof open === 'object' && open !== null && !Array.isArray(open)) {
      for (const [k, v] of Object.entries(open)) if (typeof v === 'boolean') next[k] = v
    }
    groupOpen.value = next
    loaded.value = true
  }

  function change(next: Filters): void {
    filters.value = next
    save()
  }

  function dropUndo(): void {
    if (pendingUndo !== null) {
      ui.dismissToast(pendingUndo)
      pendingUndo = null
    }
  }

  // ---- layers ----------------------------------------------------------------------------------------------

  function layerOn(layer: Pick<FilterLayer, 'key' | 'defaultOn'>): boolean {
    return isLayerOn(filters.value, layer)
  }
  function setLayer(key: string, on: boolean): void {
    dropUndo()
    change(setLayerOn(filters.value, key, on))
  }
  function setAllLayersOn(layers: readonly FilterLayer[], on: boolean): void {
    dropUndo()
    change(setAllLayers(filters.value, layers, on))
  }
  /** The list heading's switch, and the place card's Hide: off, with an Undo that lasts and survives the list or card closing (WEB-016). */
  function layerOffFromList(key: string, name: string): void {
    dropUndo()
    change(setLayerOn(filters.value, key, false))
    const id: number = ui.toast(t('list.layer_off', { layer: name }), {
      label: t('list.undo'),
      run: () => {
        if (pendingUndo === id) pendingUndo = null
        ui.dismissToast(id)
        change(setLayerOn(filters.value, key, true))
      },
    })
    pendingUndo = id
  }
  function summary(layers: readonly FilterLayer[]) {
    return layerSummary(filters.value, layers)
  }
  function groupCounts(group: LayerGroup) {
    return groupSummary(filters.value, group)
  }

  // ---- groups open or folded ---------------------------------------------------------------------------------

  function isGroupOpen(code: GroupCode | string): boolean {
    return groupOpen.value[code] !== false
  }
  function foldGroup(code: GroupCode | string, open: boolean): void {
    groupOpen.value = { ...groupOpen.value, [code]: open }
    const snapshot = { ...groupOpen.value }
    queue(() => prefs.set(GROUPS_KEY, snapshot))
  }

  // ---- the switches ----------------------------------------------------------------------------------------

  function setHighlights(on: boolean): void {
    change({ ...filters.value, highlightsOnly: on })
  }
  function setHideVisited(on: boolean): void {
    change({ ...filters.value, hideVisited: on, visitedOnly: on ? false : filters.value.visitedOnly })
  }
  /** Never written: it is a view of the wishlist, not a setting (WEB-023). */
  function setWantedOnly(on: boolean): void {
    filters.value = { ...filters.value, wantedOnly: on, visitedOnly: false }
  }
  /** The visited places and nothing else, never written either. It and Want to visit only turn each other off (I-85). */
  function setVisitedOnly(on: boolean): void {
    filters.value = { ...filters.value, visitedOnly: on, wantedOnly: false }
  }
  /** Coming back to the app after a while (I-86): no search, no start point, no view of one list. The settings stay. */
  function forgetSearch(): void {
    setSearch('')
    if (filters.value.wantedOnly || filters.value.visitedOnly) setWantedOnly(false)
    if (filters.value.near.mode !== 'off') clearNear()
  }
  function setAccess(key: AccessKey, shown: boolean): void {
    const rest = filters.value.accessShown.filter((k) => k !== key)
    const next = shown ? [...rest, key] : rest
    // Keep the fixed order of the four values, whatever order they were ticked in.
    const order: AccessKey[] = ['open', 'limited', 'unknown', 'gone']
    change({ ...filters.value, accessShown: order.filter((k) => next.includes(k)) })
  }
  function reset(): void {
    change(resetFilters(filters.value))
  }

  // ---- Places near -----------------------------------------------------------------------------------------

  function setNearMe(): void {
    change({ ...filters.value, near: { mode: 'me', stepIndex: filters.value.near.stepIndex } })
  }
  function setNearPlace(p: NearPlace): void {
    const near: Filters['near'] = { mode: 'place', placeLabel: p.label, stepIndex: filters.value.near.stepIndex }
    if (p.placeId !== undefined) near.placeId = p.placeId
    if (p.ll !== undefined) near.ll = [p.ll[0], p.ll[1]]
    change({ ...filters.value, near })
  }
  function setStep(index: number): void {
    change({ ...filters.value, near: { ...filters.value.near, stepIndex: clampStepIndex(index) } })
  }
  /** Clears the start point; the chosen distance is kept for next time. */
  function clearNear(): void {
    change({ ...filters.value, near: { mode: 'off', stepIndex: filters.value.near.stepIndex } })
  }
  /** The place a named start point stands at, once its position is known (a moved pin updates it, BUG-004). */
  function moveNearTo(ll: LatLon): void {
    const near = filters.value.near
    if (near.mode !== 'place') return
    change({ ...filters.value, near: { ...near, ll: [ll[0], ll[1]] } })
  }

  /**
   * The circle the map and list use: the start point and the radius of the chosen step. "My location" has the
   * circle only once there is a fix (`me`); a named start point carries its own position. Null when off.
   */
  function nearArea(units: DistanceUnit, me: LatLon | null): NearArea | null {
    const near = filters.value.near
    if (near.mode === 'off') return null
    const centre = near.mode === 'me' ? me : (near.ll ?? null)
    if (centre === null) return null
    return { centre, radiusM: stepRadiusM(near.stepIndex, units) }
  }

  // ---- the list's search ---------------------------------------------------------------------------------

  function setSearch(text: string): void {
    searchText.value = text
    if (text === '') searchScope.value = 'shown'
  }
  function setScope(scope: SearchScope): void {
    searchScope.value = scope
  }

  return {
    filters, loaded, searchText, searchScope, groupOpen, badge, hasNear,
    load, settled, takeLastUse, noteUse, layerOn, setLayer, setAllLayers: setAllLayersOn, layerOffFromList, summary, groupCounts,
    isGroupOpen, foldGroup, setHighlights, setHideVisited, setWantedOnly, setVisitedOnly, forgetSearch, setAccess, reset,
    setNearMe, setNearPlace, setStep, clearNear, moveNearTo, nearArea, setSearch, setScope,
  }
})
