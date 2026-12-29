// What is in the list, asked of the places store (ux.md S-07, data.md 8.2). The store narrows by layer, tier and
// access in SQL (`placeFilterFor`); what only the phone knows (visited, the wishlist, the start point) is applied
// here with the core's `isShown`, so the list and the map decide in one way (WEB-025).
import { createShownContext, isShown, parseSearch, placeFilterFor, progress } from '@rocks/core/filters'
import type { Filters, NearArea, ShownContext } from '@rocks/core/filters'
import { BOUNDS, distanceMetres } from '@rocks/core/geo'
import type { LatLon } from '@rocks/core/geo'
import { ACCESS_CODES, accessCode } from '@rocks/core/places'
import type { Box, LayerRow, PlaceFilter, PlaceRow, PlacesStore } from '@rocks/core/ports'
import type { ListMode } from '@rocks/core/filters'
import { listMode } from '@rocks/core/filters'
import { circleBox, placesInCircle, searchAll } from './exhaust'
import type { ListPlace } from './model'

/** The store's own limits (data.md 8.2): a box gives at most this many rows, a search this many numbers. */
export const BOX_LIMIT = 5000
export const SEARCH_CAP = 5000

export type SearchScope = 'shown' | 'everything'

export interface ListQuery {
  filters: Filters
  layers: readonly LayerRow[]
  visited: ReadonlySet<string>
  wanted: ReadonlySet<string>
  near: NearArea | null
  /** The map's view, for the in view list. */
  box: Box | null
  text: string
  scope: SearchScope
  /** The places a notification named, lead first, with their distance as of the alert. Null for no alert list. */
  alert?: readonly { id: string; distM: number }[] | null
  /** Work out "N of M places shown visited" as well (one more query set; the sheet asks once per open). */
  withProgress?: boolean
}

export interface ListResult {
  mode: ListMode
  hasNear: boolean
  hasSearch: boolean
  places: ListPlace[]
  /** The number the count line states: every match, not only the rows held. */
  total: number
  /** The in view list holds only the places nearest the middle of the map, `places.length` of `total`. */
  truncated: boolean
  /** Places the search found that the filters hide (the default scope only). */
  hiddenMore: number
  progress: { done: number; total: number } | null
}

const toLatLon = (p: { lat5: number; lon5: number }): LatLon => [p.lat5 / 100_000, p.lon5 / 100_000]

function withDistances(rows: readonly PlaceRow[], from: LatLon | null): ListPlace[] {
  if (from === null) return [...rows]
  return rows.map((r) => ({ ...r, distM: distanceMetres(from, toLatLon(r)) }))
}

/** The ids Want to visit only or Visited only shows and nothing else, or null with neither on. */
function onlyIds(q: ListQuery): ReadonlySet<string> | null {
  return q.filters.wantedOnly ? q.wanted : q.filters.visitedOnly ? q.visited : null
}

function shownContext(q: ListQuery, o: { near: boolean; hideVisited?: boolean }): ShownContext {
  const filters = { ...q.filters, hideVisited: o.hideVisited ?? q.filters.hideVisited }
  return createShownContext(filters, q.layers, q.visited, q.wanted, o.near ? q.near : null)
}

/** The rows that pass `isShown` for this context. */
function onlyShown(rows: readonly PlaceRow[], c: ShownContext): PlaceRow[] {
  return rows.filter((r) => isShown(r, c))
}

async function allVisited(store: PlacesStore, ids: ReadonlySet<string>): Promise<PlaceRow[]> {
  return ids.size === 0 ? [] : store.byIds([...ids])
}

/**
 * "N of M places shown visited" (WEB-056): M is the shown places that are not gone, N the visited ones among them.
 * With no start point and no wishlist view M comes from a count in SQL; otherwise from the rows already held.
 */
async function progressOf(store: PlacesStore, q: ListQuery, held: readonly PlaceRow[], narrowed: boolean): Promise<{ done: number; total: number }> {
  if (narrowed) return progress(held, q.visited)
  const base = placeFilterFor(q.filters, q.layers)
  const codes = ACCESS_CODES.filter((c) => c !== 3 && q.filters.accessShown.some((k) => accessCode(k) === c))
  if (codes.length === 0) return { done: 0, total: 0 }
  const whole: Box = { ...BOUNDS }
  const count = await store.countBox(whole, { ...base, access: codes })
  const visitedHere = onlyShown(await allVisited(store, q.visited), shownContext(q, { near: false, hideVisited: false })).filter((r) => r.access !== 3)
  return q.filters.hideVisited
    ? { done: 0, total: Math.max(0, count - visitedHere.length) }
    : { done: visitedHere.length, total: count }
}

export async function runListQuery(store: PlacesStore, q: ListQuery): Promise<ListResult> {
  const search = parseSearch(q.text)
  const near = q.near
  const mode = listMode({ alert: !!q.alert, wantedOnly: q.filters.wantedOnly, visitedOnly: q.filters.visitedOnly, hasSearch: search !== null, hasNear: near !== null })
  const from = near?.centre ?? null
  const base: Omit<ListResult, 'places' | 'total' | 'truncated' | 'hiddenMore' | 'progress'> = {
    mode,
    hasNear: near !== null,
    hasSearch: search !== null,
  }
  const done = async (places: ListPlace[], o: { total?: number; truncated?: boolean; hiddenMore?: number; narrowed: boolean }): Promise<ListResult> => ({
    ...base,
    places,
    total: o.total ?? places.length,
    truncated: o.truncated ?? false,
    hiddenMore: o.hiddenMore ?? 0,
    progress: q.withProgress ? await progressOf(store, q, places, o.narrowed) : null,
  })

  // 1. A list opened from a notification: exactly the places it named, in the order given.
  if (q.alert) {
    const rows = await store.byIds(q.alert.map((a) => a.id))
    const byId = new Map(rows.map((r) => [r.id, r]))
    const places: ListPlace[] = []
    for (const a of q.alert) {
      const r = byId.get(a.id)
      if (r) places.push({ ...r, distM: a.distM })
    }
    return done(places, { narrowed: true })
  }

  // 2. The wishlist, or the visited places, wherever they are, still inside a start point's distance. Typed words narrow
  //    them too.
  const only = onlyIds(q)
  if (only !== null) {
    let rows = only.size === 0 ? [] : await store.byIds([...only])
    if (search !== null && rows.length > 0) {
      const ns = await store.numbersForIds(rows.map((r) => r.id))
      const found = await store.search({ text: q.text, scope: 'everything', restrictTo: [...ns.values()], cap: SEARCH_CAP })
      const keep = new Set(found.ns)
      rows = rows.filter((r) => keep.has(r.n))
    }
    const shown = onlyShown(rows, shownContext(q, { near: true }))
    return done(withDistances(shown, from), { narrowed: true })
  }

  // 3. Typed words: the places that have every word, in the shown places or in everything. Every match is read (the
  //    store gives 5,000 at a time) and the start point's circle is part of the question, not applied to a cut list.
  if (search !== null) {
    const circle = near === null ? undefined : (circleBox(near.centre, near.radiusM) ?? undefined)
    const inCircle = (r: PlaceRow): boolean => near === null || distanceMetres(near.centre, toLatLon(r)) <= near.radiusM
    if (near !== null && circle === undefined) return done([], { narrowed: true })
    const shownOnly = q.scope === 'shown'
    const filter: PlaceFilter | undefined = shownOnly ? placeFilterFor(q.filters, q.layers) : undefined
    const ns = await searchAll(store, { text: q.text, scope: shownOnly ? 'shown' : 'everything', filter }, circle)
    const rows = ns.length === 0 ? [] : await store.byNumbers(ns)
    const kept = (shownOnly ? onlyShown(rows, shownContext(q, { near: true })) : rows).filter(inCircle)
    let hiddenMore = 0
    if (shownOnly) {
      // What the filters hide: the matches (inside the circle, when there is one) that are not in the list.
      const everything =
        near === null
          ? await store.countSearch({ text: q.text, scope: 'everything', cap: SEARCH_CAP })
          : (await store.byNumbers(await searchAll(store, { text: q.text, scope: 'everything' }, circle))).filter(inCircle).length
      hiddenMore = Math.max(0, everything - kept.length)
    }
    return done(withDistances(kept, from), { hiddenMore, narrowed: near !== null })
  }

  // 4. Places near: every place inside the circle, nearest first (the list sorts), not only the nearest few hundred.
  if (near !== null) {
    const rows = await placesInCircle(store, near.centre, near.radiusM, placeFilterFor(q.filters, q.layers))
    const shown = onlyShown(rows, shownContext(q, { near: true }))
    return done(withDistances(shown, from).sort((a, b) => (a.distM as number) - (b.distM as number) || a.n - b.n), { narrowed: true })
  }

  // 5. What is in view. A view with more places than the store gives holds the ones nearest its middle, and says so.
  if (q.box === null) return done([], { narrowed: false })
  const filter = placeFilterFor(q.filters, q.layers)
  const { rows, truncated } = await store.box(q.box, filter, BOX_LIMIT, { nearTo: middleOf(q.box) })
  const shown = onlyShown(rows, shownContext(q, { near: false }))
  const total = truncated ? await countBoxShown(store, q, q.box) : shown.length
  return done(shown, { total, truncated, narrowed: false })
}

/** The middle of a box, as the store wants a point. */
function middleOf(b: Box): { lat5: number; lon5: number } {
  return { lat5: Math.round((b.la0 + b.la1) / 2), lon5: Math.round((b.lo0 + b.lo1) / 2) }
}

/** How many places the filters show inside a box: counted in SQL, less the visited ones when they are hidden. */
async function countBoxShown(store: PlacesStore, q: ListQuery, box: Box): Promise<number> {
  const filter = placeFilterFor(q.filters, q.layers)
  const count = await store.countBox(box, filter)
  if (!q.filters.hideVisited || q.visited.size === 0) return count
  const here = (await allVisited(store, q.visited)).filter((r) => r.lat5 >= box.la0 && r.lat5 <= box.la1 && r.lon5 >= box.lo0 && r.lon5 <= box.lo1)
  const shownVisited = onlyShown(here, shownContext(q, { near: false, hideVisited: false }))
  return Math.max(0, count - shownVisited.length)
}

/** What the row does not carry: the artist or author, read from the card for the rows in view and kept. */
export interface RowExtra {
  artist: string | null
  author: string | null
  /** The number of parts of a multi-part place (the card's item count), else null. */
  count: number | null
}

export async function readExtras(store: PlacesStore, rows: readonly { n: number }[], cache: Map<number, RowExtra>): Promise<void> {
  for (const r of rows) {
    if (cache.has(r.n)) continue
    const card = await store.card(r.n)
    cache.set(r.n, { artist: card?.detail.artist ?? null, author: card?.detail.author ?? null, count: card?.detail.itemCount ?? null })
  }
}

/**
 * How many places the filters show, anywhere on the map, for the sheet's footer ("33,135 places shown"). The layers,
 * highlights and access are counted in SQL; hide visited takes off the visited places that would otherwise show.
 * With a start point or the wishlist the rows are fetched and counted (every place inside the circle).
 */
export async function countShown(store: PlacesStore, q: ListQuery): Promise<number> {
  const only = onlyIds(q)
  if (only !== null) {
    const rows = only.size === 0 ? [] : await store.byIds([...only])
    return onlyShown(rows, shownContext(q, { near: true })).length
  }
  const filter = placeFilterFor(q.filters, q.layers)
  if (q.near !== null) {
    const rows = await placesInCircle(store, q.near.centre, q.near.radiusM, filter)
    return onlyShown(rows, shownContext(q, { near: true })).length
  }
  if (filter.layers !== undefined && filter.layers.length === 0) return 0
  if (filter.access !== undefined && filter.access.length === 0) return 0
  const count = await store.countBox({ ...BOUNDS }, filter)
  if (!q.filters.hideVisited) return count
  const visited = onlyShown(await allVisited(store, q.visited), shownContext(q, { near: false, hideVisited: false }))
  return Math.max(0, count - visited.length)
}

/**
 * How many places the filters show in the map's view (the number on the List button). The layers, highlights and
 * access are counted in SQL for the box; hide visited takes off the visited places that would otherwise show and lie
 * in the box. With a start point or the wishlist the count is of those, as the footer counts them.
 */
export async function countInView(store: PlacesStore, q: ListQuery): Promise<number> {
  if (onlyIds(q) !== null || q.near !== null) {
    // The list's own answer, typed words included: the number on the button is the number the list would state.
    if (parseSearch(q.text) !== null) return (await runListQuery(store, { ...q, box: null, withProgress: false })).total
    return countShown(store, { ...q, box: null })
  }
  if (q.box === null) return 0
  const box = q.box
  const filter = placeFilterFor(q.filters, q.layers)
  if (parseSearch(q.text) !== null) {
    // Typed words: the matching places in view that the filters show.
    const request = { text: q.text, scope: 'shown' as const, filter, box, cap: SEARCH_CAP }
    const found = await store.countSearch(request)
    if (!q.filters.hideVisited || q.visited.size === 0 || found === 0) return found
    const ns = [...(await store.numbersForIds(onlyShown(await allVisited(store, q.visited), shownContext(q, { near: false, hideVisited: false })).map((r) => r.id))).values()]
    return ns.length === 0 ? found : Math.max(0, found - (await store.countSearch({ ...request, restrictTo: ns })))
  }
  return countBoxShown(store, q, box)
}
