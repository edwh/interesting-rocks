// What the list draws (ux.md S-07): rows made from places, sections with their headings, the count line, the empty
// message and the window of rows that is actually in the DOM. No Vue here: the sheet gives it data and draws what
// it returns. The rules themselves (modes, order, sections, tags) are @rocks/core/filters; this joins them to
// the words and the formatting.
// text-keys: list.count_view list.count_match_one list.count_match_other list.count_near list.count_wanted list.count_wanted_near list.count_visited list.count_visited_near list.alert_head list.count_match_near_one list.count_match_near_other
// text-keys: list.partial
// text-keys: list.empty_wanted_near list.empty_wanted list.empty_visited_near list.empty_visited list.empty_near list.empty_search list.empty_view
import { buildSections, listCountKey, listEmptyKey, listLayout, rowSubtitle, rowTag } from '@rocks/core/filters'
import type { ListLayout, ListMode, ListModeInput, RowTag } from '@rocks/core/filters'
import { fmtDate, fmtDistance, fmtNearStep, fmtNumber } from '@rocks/core/format'
import type { Units } from '@rocks/core/format'
import { accessKey } from '@rocks/core/places'
import type { AccessKey } from '@rocks/core/places'
import type { LayerRow, NearRow, PlaceRow } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'
import type { LatLon } from '@rocks/core/geo'
import { NO_LAYER_IDX } from '~/lib/places/rows'
import type { OwnListInfo } from '~/lib/places/rows'

/** A place as the list holds it: the row, how far it is from the start point (near mode), and the artist or author
 * when they have been read (the places row does not carry them, so the sheet fetches them for the rows in view). */
export type ListPlace = PlaceRow & {
  distM?: number
  artist?: string | null
  author?: string | null
  count?: number | null
  /** One of the person's own places not yet on the map for everyone (new-places.md 2.6), merged into view and near modes. */
  own?: OwnListInfo
}

export interface ListContext {
  layers: readonly LayerRow[]
  /** Place id to the day it was visited, `YYYY-MM-DD`. */
  visited: ReadonlyMap<string, string>
  wanted: ReadonlySet<string>
  units: Units
}

export interface RowView {
  kind: 'row'
  id: string
  /** The row number, for the card and the map. */
  n: number
  layer: number
  layerKey: string
  layerName: string
  /** The layer's colour and glyph ink and icon, for the mini pin. */
  colour: string
  ink: string
  icon: string
  name: string
  /** "[artist or author] · [place, else kind, else the layer's kind for the grade]", empty when there is nothing. */
  subtitle: string
  tag: RowTag | null
  /** The tag as words ("Visited 5 Dec 2026", "On your list", "0.4 mi", "3 parts"), empty for none. */
  tagText: string
  access: AccessKey
  /** "Access: Free public access". */
  accessText: string
  /** The whole row's accessible name: name, layer, access, then the visited date or wanted. */
  accessibleName: string
  visited: boolean
  wanted: boolean
  /** One of the person's own places: the square mini pin, faded when not accepted. */
  own?: { faded: boolean }
}

export interface HeadingView {
  kind: 'heading'
  /** The layer's idx, or null for the single "Nearest first" section. */
  layer: number | null
  layerKey: string | null
  label: string
  count: number
  /** The layer's switch. Absent (null) for "Nearest first". */
  on: boolean | null
  switchLabel: string
}

export type ListItem = HeadingView | RowView

export interface ChipView {
  layer: number
  layerKey: string
  name: string
  count: number
  on: boolean
  switchLabel: string
  colour: string
  ink: string
  icon: string
}

export interface ListInput {
  places: readonly ListPlace[]
  mode: ListModeInput
  context: ListContext
  /** Whether a layer is on (its switch). Layers that are not known count as on. */
  layerOn: (layerKey: string) => boolean
  /** The map's centre, for "nearest to the middle of the map" in view mode. */
  centre?: LatLon
  /** The start point of Places near, for the nearest-first order. */
  near?: LatLon
}

export interface ListModel {
  mode: ListMode
  layout: ListLayout
  items: ListItem[]
  strip: ChipView[] | null
  /** Rows in the list (not counting headings). */
  count: number
}

const ACCESS_TEXT: Readonly<Record<AccessKey, TextKey>> = {
  open: 'filters.access_open',
  limited: 'filters.access_limited',
  gone: 'filters.access_gone',
  unknown: 'filters.access_unknown',
}

export function accessText(key: AccessKey): string {
  return t(ACCESS_TEXT[key])
}

export function tagText(tag: RowTag | null, units: Units): string {
  if (tag === null) return ''
  switch (tag.kind) {
    case 'visited':
      return t('list.visited_tag', { date: fmtDate(tag.date, 'short') })
    case 'wanted':
      return t('list.wanted_tag')
    case 'distance':
      return fmtDistance(tag.metres, units)
    case 'parts':
      return t('list.multi_tag', { n: tag.n })
  }
}

/** One place as a row. The layer is looked up by its idx; a place whose layer is missing still gets a row. */
export function rowView(p: ListPlace, ctx: ListContext, withDistance: boolean): RowView {
  const layer = ctx.layers.find((l) => l.idx === p.layer)
  const visitedOn = ctx.visited.get(p.id) ?? null
  const wanted = ctx.wanted.has(p.id)
  const tag = rowTag({
    visitedOn,
    wanted,
    distanceM: withDistance && p.distM !== undefined ? p.distM : null,
    // The places row does not carry the number of parts; the sheet reads it from the card for the rows it draws.
    count: p.count ?? null,
  })
  const access = accessKey(p.access) ?? 'unknown'
  const subtitle = rowSubtitle(
    { artist: p.artist, author: p.author, place: p.place, kind: p.kind, grade: p.grade },
    { kinds: layer?.kinds ?? null },
  ).join(' · ')
  const layerName = layer?.name ?? ''
  const accessLine = t('list.access_sr', { label: accessText(access) })
  const tagWords = tagText(tag, ctx.units)
  const accessibleName = [p.name, layerName, accessLine, tag?.kind === 'visited' || tag?.kind === 'wanted' ? tagWords : '']
    .filter((s) => s !== '')
    .join('. ')
  return {
    kind: 'row',
    id: p.id,
    n: p.n,
    layer: p.layer,
    layerKey: layer?.key ?? '',
    layerName,
    colour: layer?.color ?? '',
    ink: layer?.ink ?? '',
    icon: layer?.icon ?? 'star',
    name: p.name,
    subtitle,
    tag,
    tagText: tagWords,
    access,
    accessText: accessLine,
    accessibleName,
    visited: visitedOn !== null,
    wanted,
  }
}

/**
 * One of the person's own places as a row (ux.md S-07 "Places you added"): the square mini pin in its look, the badge and the
 * state word as the second line, the distance in near mode; no access, visited or wanted.
 */
export function ownRowView(p: ListPlace & { own: OwnListInfo }, ctx: ListContext, withDistance: boolean): RowView {
  const layer = ctx.layers.find((l) => l.idx === p.layer)
  const tag: RowTag | null = withDistance && p.distM !== undefined ? { kind: 'distance', metres: p.distM } : null
  const layerName = layer?.name ?? t('place_mine.layer_none')
  const badge = t('place_mine.badge')
  return {
    kind: 'row',
    id: p.id,
    n: p.n,
    layer: p.layer,
    layerKey: layer?.key ?? '',
    layerName,
    colour: p.own.look.colour,
    ink: p.own.look.ink,
    icon: p.own.look.icon,
    name: p.name,
    subtitle: `${badge} · ${p.own.stateText}`,
    tag,
    tagText: tagText(tag, ctx.units),
    access: 'open',
    accessText: '',
    accessibleName: [p.name, layerName, badge, p.own.stateText].join('. '),
    visited: false,
    wanted: false,
    own: { faded: p.own.faded },
  }
}

/** Sorted, sectioned and turned into the flat list of headings and rows the sheet draws (WEB-052, WEB-053). */
export function buildListModel(input: ListInput): ListModel {
  const layout = listLayout(input.mode)
  const nearMode = layout.sections === 'nearest' && layout.order === 'distance'
  const built = buildSections(input.places, layout, { layers: input.context.layers, centre: input.centre, near: input.near })
  const byIdx = new Map(input.context.layers.map((l) => [l.idx, l]))
  const items: ListItem[] = []
  let count = 0
  for (const section of built.sections) {
    if (section.layer === null) {
      if (layout.mode !== 'alert') {
        items.push({ kind: 'heading', layer: null, layerKey: null, label: t('list.nearest'), count: section.count, on: null, switchLabel: '' })
      }
    } else {
      const layer = byIdx.get(section.layer)
      // the person's own places of no layer ("I am not sure") are listed under "Layer not chosen"
      const name = layer?.name ?? (section.layer === NO_LAYER_IDX ? t('place_mine.layer_none') : '')
      const switches = layout.layerSwitches === 'headings'
      items.push({
        kind: 'heading',
        layer: section.layer,
        layerKey: layer?.key ?? null,
        label: t('list.layer_n', { layer: name, n: fmtNumber(section.count) }),
        count: section.count,
        on: switches && layer ? input.layerOn(layer.key) : null,
        switchLabel: switches ? t('list.layer_switch', { layer: name }) : '',
      })
    }
    for (const p of section.rows) {
      const withDistance = nearMode || layout.mode === 'alert'
      items.push(p.own ? ownRowView(p as ListPlace & { own: OwnListInfo }, input.context, withDistance) : rowView(p, input.context, withDistance))
      count++
    }
  }
  const strip: ChipView[] | null =
    built.strip === null
      ? null
      : built.strip.map((c) => {
          const layer = byIdx.get(c.layer)
          const name = layer?.name ?? ''
          return {
            layer: c.layer,
            layerKey: layer?.key ?? '',
            name,
            count: c.count,
            on: layer ? input.layerOn(layer.key) : true,
            switchLabel: t('list.layer_switch', { layer: name }),
            colour: layer?.color ?? '',
            ink: layer?.ink ?? '',
            icon: layer?.icon ?? 'star',
          }
        })
  return { mode: layout.mode, layout, items, strip, count }
}

export interface CountLineInput {
  mode: ListMode
  /** How many places the line counts (the whole match set, not the rows drawn). */
  n: number
  hasNear: boolean
  /** The step and units of the circle, and the name of the start point ("your location" or its label). */
  stepIndex: number
  units: Units
  nearName: string
}

/** The count line: the first `count_*` key that fits the mode, with its numbers formatted (S-07 modes). */
export function countLine(i: CountLineInput): string {
  const { key, n } = listCountKey(i.mode, i.n, i.hasNear)
  return t(key as TextKey, {
    n: fmtNumber(n),
    distance: i.hasNear ? fmtNearStep(i.stepIndex, i.units) : '',
    name: i.nearName,
  })
}

/** The words for an empty list in this mode. */
export function emptyText(mode: ListMode, hasNear: boolean): string {
  return t(listEmptyKey(mode, hasNear) as TextKey)
}

/** "1 more place matches but is hidden by your filters." (BUG-005); empty when nothing is hidden. */
export function hiddenMoreText(n: number): string {
  if (n <= 0) return ''
  return n === 1 ? t('list.hidden_more_one') : t('list.hidden_more_other', { n: fmtNumber(n) })
}

/** "Showing the 5,000 nearest the middle of the map." when the in view list holds only part of the view; else empty. */
export function partialText(r: { truncated: boolean; places: readonly unknown[] }): string {
  return r.truncated ? t('list.partial', { n: fmtNumber(r.places.length) }) : ''
}

/** The progress line's numbers, ready for `tParts`: "N of M places shown visited" (WEB-056). */
export function progressParams(done: number, total: number): { n: string; m: string } {
  return { n: fmtNumber(done), m: fmtNumber(total) }
}

// ---- the window of rows that is in the DOM --------------------------------------------------------------------

export interface ListWindow {
  /** Index of the first item drawn, and one past the last. */
  start: number
  end: number
  /** Space above the first drawn item and below the last, in pixels. */
  before: number
  after: number
  /** Total height of all items. */
  total: number
}

/**
 * Which items to draw for a scroll position. Heights are fixed per kind (rows and headings are set in rem, so the
 * caller works them out from the root font size), which keeps this exact with no measuring. `overscan` items are
 * drawn above and below the view so a fast scroll never shows a gap.
 */
export function windowItems(
  items: readonly Pick<ListItem, 'kind'>[],
  heights: { row: number; heading: number },
  scrollTop: number,
  viewport: number,
  overscan = 6,
): ListWindow {
  const h = (i: number): number => (items[i]?.kind === 'heading' ? heights.heading : heights.row)
  let total = 0
  for (let i = 0; i < items.length; i++) total += h(i)
  let y = 0
  let first = 0
  while (first < items.length && y + h(first) <= scrollTop) y += h(first++)
  let last = first
  let yEnd = y
  while (last < items.length && yEnd < scrollTop + viewport) yEnd += h(last++)
  const start = Math.max(0, first - overscan)
  const end = Math.min(items.length, last + overscan)
  let before = 0
  for (let i = 0; i < start; i++) before += h(i)
  let drawn = 0
  for (let i = start; i < end; i++) drawn += h(i)
  return { start, end, before, after: Math.max(0, total - before - drawn), total }
}

/** Index of the heading that sticks at the top for this scroll position, or -1 (WEB-053: sticky headings). */
export function stickyHeadingAt(items: readonly Pick<ListItem, 'kind'>[], heights: { row: number; heading: number }, scrollTop: number): number {
  let y = 0
  let current = -1
  for (let i = 0; i < items.length; i++) {
    if (y > scrollTop) break
    if (items[i]?.kind === 'heading') current = i
    y += items[i]?.kind === 'heading' ? heights.heading : heights.row
  }
  return current
}

export type { NearRow }
