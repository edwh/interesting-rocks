import { distanceMetres, type LatLon } from '../geo/distance'

/** Which list is showing. Tested in this order: alert, wishlist, search, near, in view (S-07, WEB-050). */
export type ListMode = 'alert' | 'wanted' | 'visited' | 'search' | 'near' | 'view'

export interface ListModeInput {
  /** The list opened from a notification: exactly the places it named. */
  alert: boolean
  wantedOnly: boolean
  visitedOnly?: boolean
  hasSearch: boolean
  hasNear: boolean
}

export function listMode(i: ListModeInput): ListMode {
  if (i.alert) return 'alert'
  if (i.wantedOnly) return 'wanted'
  if (i.visitedOnly) return 'visited'
  if (i.hasSearch) return 'search'
  if (i.hasNear) return 'near'
  return 'view'
}

/**
 * The catalogue key for the count line and the number to put in it. The caller adds `distance` and `name`
 * where the text has them. Only a search match has a singular form.
 */
export function listCountKey(mode: ListMode, n: number, hasNear: boolean): { key: string; n: number } {
  switch (mode) {
    case 'alert':
      return { key: 'list.alert_head', n }
    case 'wanted':
      return { key: hasNear ? 'list.count_wanted_near' : 'list.count_wanted', n }
    case 'visited':
      return { key: hasNear ? 'list.count_visited_near' : 'list.count_visited', n }
    case 'search': {
      const form = n === 1 ? 'one' : 'other'
      return { key: hasNear ? `list.count_match_near_${form}` : `list.count_match_${form}`, n }
    }
    case 'near':
      return { key: 'list.count_near', n }
    case 'view':
      return { key: 'list.count_view', n }
  }
}

/** The empty message for the mode (WEB-055). The alert list is never empty. */
export function listEmptyKey(mode: ListMode, hasNear: boolean): string {
  switch (mode) {
    case 'wanted':
      return hasNear ? 'list.empty_wanted_near' : 'list.empty_wanted'
    case 'visited':
      return hasNear ? 'list.empty_visited_near' : 'list.empty_visited'
    case 'near':
      return 'list.empty_near'
    case 'search':
      return 'list.empty_search'
    default:
      return 'list.empty_view'
  }
}

export interface ListLayout {
  mode: ListMode
  /** "layers": one section per layer with its heading. "nearest": one section, "Nearest first". */
  sections: 'layers' | 'nearest'
  /** Inside a section: nearest to the map centre, nearest to the start point, alphabetical, or as given. */
  order: 'centre' | 'distance' | 'alpha' | 'given'
  /** Where the per-layer switches sit: on each heading, on a strip of chips at the top, or nowhere. */
  layerSwitches: 'headings' | 'strip' | 'none'
}

export function listLayout(i: ListModeInput): ListLayout {
  const mode = listMode(i)
  if (mode === 'alert') return { mode, sections: 'nearest', order: 'given', layerSwitches: 'none' }
  if (i.hasNear) return { mode, sections: 'nearest', order: 'distance', layerSwitches: i.wantedOnly || i.visitedOnly ? 'none' : 'strip' }
  return { mode, sections: 'layers', order: i.hasSearch ? 'alpha' : 'centre', layerSwitches: i.wantedOnly || i.visitedOnly ? 'none' : 'headings' }
}

/** What a list needs to know about a row to place it. A `PlaceRow` fits. */
export interface ListRow {
  id: string
  layer: number
  name: string
  lat5: number
  lon5: number
}

export interface ListSection<T extends ListRow = ListRow> {
  /** The layer's idx, or null for the single "Nearest first" section. */
  layer: number | null
  /** The full number of rows, whatever the cap leaves in `rows`. Headings show this. */
  count: number
  rows: T[]
}

export interface BuiltList<T extends ListRow = ListRow> {
  sections: ListSection<T>[]
  /** In nearest-first mode with switches: one chip per layer present, in manifest order, with its count. */
  strip: { layer: number; count: number }[] | null
}

const collator = new Intl.Collator('en-GB')
const pointOf = (r: ListRow): LatLon => [r.lat5 / 100_000, r.lon5 / 100_000]
const byId = (a: ListRow, b: ListRow) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function sortRows<T extends ListRow>(rows: T[], order: ListLayout['order'], from: LatLon | undefined): T[] {
  if (order === 'given') return [...rows]
  if (order === 'alpha') return [...rows].sort((a, b) => collator.compare(a.name, b.name) || byId(a, b))
  if (!from) return [...rows].sort(byId)
  return rows
    .map((r) => ({ r, d: distanceMetres(from, pointOf(r)) }))
    .sort((a, b) => a.d - b.d || byId(a.r, b.r))
    .map((x) => x.r)
}

/**
 * Sorts and sections rows for the layout (WEB-052, WEB-053). `layers` gives the manifest order. `centre` is the
 * map's centre (order "centre"), `near` the start point (order "distance"). No row is dropped: see `capSections`.
 */
export function buildSections<T extends ListRow>(
  rows: readonly T[],
  layout: ListLayout,
  opts: { layers: readonly { idx: number }[]; centre?: LatLon; near?: LatLon },
): BuiltList<T> {
  const from = layout.order === 'distance' ? opts.near : opts.centre
  const rank = new Map(opts.layers.map((l, i) => [l.idx, i]))
  const present = [...new Set(rows.map((r) => r.layer))].sort(
    (a, b) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER) || a - b,
  )
  if (layout.sections === 'nearest') {
    const strip =
      layout.layerSwitches === 'strip'
        ? present.map((layer) => ({ layer, count: rows.filter((r) => r.layer === layer).length }))
        : null
    return { sections: [{ layer: null, count: rows.length, rows: sortRows([...rows], layout.order, from) }], strip }
  }
  const sections = present.map((layer) => {
    const inLayer = rows.filter((r) => r.layer === layer)
    return { layer, count: inLayer.length, rows: sortRows(inLayer, layout.order, from) }
  })
  return { sections, strip: null }
}

export interface CappedList<T extends ListRow = ListRow> {
  sections: ListSection<T>[]
  shown: number
  total: number
  capped: boolean
}

/**
 * Cuts a list to `cap` rows fairly (BUG-006): the budget is shared between the sections, a small section keeps
 * all its rows and hands back what it does not use, and the leftover goes to the first sections. Headings keep
 * their full `count`. The app's list is virtualised and needs no cap; this is for a plain list and a GPX preview.
 * A cap that is not a positive whole number cuts nothing.
 */
export function capSections<T extends ListRow>(sections: readonly ListSection<T>[], cap: number): CappedList<T> {
  const total = sections.reduce((n, s) => n + s.rows.length, 0)
  if (!Number.isInteger(cap) || cap <= 0 || total <= cap) return { sections: [...sections], shown: total, total, capped: false }
  const alloc = sections.map(() => 0)
  const active = sections.map((s, i) => i).filter((i) => (sections[i] as ListSection<T>).rows.length > 0)
  const bySize = [...active].sort((a, b) => (sections[a] as ListSection<T>).rows.length - (sections[b] as ListSection<T>).rows.length || a - b)
  let remaining = cap
  let left = active.length
  const rest = new Set(active)
  for (const i of bySize) {
    const size = (sections[i] as ListSection<T>).rows.length
    if (size > Math.floor(remaining / left)) break
    alloc[i] = size
    remaining -= size
    left--
    rest.delete(i)
  }
  if (left > 0) {
    const base = Math.floor(remaining / left)
    let extra = remaining - base * left
    for (const i of active) {
      if (!rest.has(i)) continue
      alloc[i] = base + (extra > 0 ? 1 : 0)
      if (extra > 0) extra--
    }
  }
  return {
    sections: sections.map((s, i) => ({ ...s, rows: s.rows.slice(0, alloc[i]) })),
    shown: alloc.reduce((a, b) => a + b, 0),
    total,
    capped: true,
  }
}

/** What narrows a capped list: a shorter distance, a closer zoom, or a more exact search. Never "zoom in" for a search (BUG-006). */
export function capHint(mode: ListMode): 'shorten' | 'zoom' | 'refine' {
  return mode === 'near' ? 'shorten' : mode === 'view' ? 'zoom' : 'refine'
}

/** The parts of a row's second line, to be joined with " · " (WEB-051). */
export function rowSubtitle(
  p: { artist?: string | null; author?: string | null; place?: string | null; kind?: string | null; grade?: string | null },
  layer: { kinds?: Readonly<Record<string, string>> | null },
): string[] {
  const second = p.place || p.kind || (p.grade ? layer.kinds?.[p.grade] : undefined)
  return [p.artist || p.author, second].filter((v): v is string => !!v)
}

export type RowTag =
  | { kind: 'visited'; date: string }
  | { kind: 'wanted' }
  | { kind: 'distance'; metres: number }
  | { kind: 'parts'; n: number }

/** The tag at the right of a row: visited, else wanted, else the distance (near mode only), else the number of parts (WEB-051). */
export function rowTag(i: { visitedOn: string | null; wanted: boolean; distanceM: number | null; count: number | null }): RowTag | null {
  if (i.visitedOn) return { kind: 'visited', date: i.visitedOn }
  if (i.wanted) return { kind: 'wanted' }
  if (i.distanceM !== null) return { kind: 'distance', metres: i.distanceM }
  if (i.count !== null && i.count > 1) return { kind: 'parts', n: i.count }
  return null
}
