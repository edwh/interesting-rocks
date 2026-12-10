// The map's small decisions as plain functions (architecture.md 9.3, 9.7, ux.md D-UX-17), so the canvas and the DOM
// layers only do what these say and the rules are tested without a browser.
import type { Cancel, Clock } from '@rocks/core/ports'
import { DOM_BACK, DOM_MAX } from './protocol'
import type { Bbox, MapItem } from './protocol'

export type DrawMode = 'dom' | 'canvas'

/**
 * DOM markers up to 300 items, one canvas above, with a gap before it switches back (below 240), so a view that
 * hovers around 300 items does not rebuild itself on every move. `prev` is null before the first draw.
 */
export function nextDrawMode(prev: DrawMode | null, count: number): DrawMode {
  if (prev === 'canvas') return count < DOM_BACK ? 'dom' : 'canvas'
  return count > DOM_MAX ? 'canvas' : 'dom'
}

/** The box the clusters are asked for: the view grown by `fraction` of its size on every side. */
export function paddedBbox(b: { west: number; south: number; east: number; north: number }, fraction: number): Bbox {
  const dx = (b.east - b.west) * fraction
  const dy = (b.north - b.south) * fraction
  return [b.west - dx, b.south - dy, b.east + dx, b.north + dy]
}

/** The integer zoom clusters are asked at. */
export function clusterZoom(zoom: number): number {
  return Math.min(19, Math.max(0, Math.round(zoom)))
}

// ---- a place under the card ---------------------------------------------------------------------------------

/** How much of the screen the place card covers from the bottom at its half height (ux.md D-UX-27: 62dvh). */
export const CARD_COVER = 0.62
/** Room kept between a lifted pin and the top of the screen (the search and layer buttons), the card, and the sides. */
const LIFT_TOP = 72
const LIFT_GAP = 40
const LIFT_SIDE = 28

/**
 * Where the map must move so that a pin is visible above a card covering the bottom `cover` of a view of `size`
 * pixels (D-UX-27): the pan, in pixels, that puts the pin in the middle of the part that shows. Null when the pin is
 * already in that part with room round it, and the map stays where it is.
 */
export function liftPan(pin: { x: number; y: number }, size: { x: number; y: number }, cover = CARD_COVER): { dx: number; dy: number } | null {
  const visible = size.y * (1 - cover)
  const top = Math.min(LIFT_TOP, visible / 2)
  const bottom = Math.max(top, visible - LIFT_GAP)
  const insideY = pin.y >= top && pin.y <= bottom
  const insideX = pin.x >= LIFT_SIDE && pin.x <= size.x - LIFT_SIDE
  if (insideX && insideY) return null
  const toY = Math.max(top, Math.min(bottom, (top + bottom) / 2))
  const toX = insideX ? pin.x : size.x / 2
  return { dx: pin.x - toX, dy: pin.y - toY }
}

/** Room kept between a pin and the bottom of a wide map: the Filters, List and Locate row, and the credit over it. */
const SIDE_BOTTOM = 120

/**
 * The same for a wide window (ux.md 1.5), where the card is a panel covering the left `left` pixels of the map: the pan
 * that puts the pin in the middle of the part beside the panel, or null when it already shows there with room round it.
 * A pin that is only too high or too low moves up or down, not sideways.
 */
export function sidePan(pin: { x: number; y: number }, size: { x: number; y: number }, left: number): { dx: number; dy: number } | null {
  const x0 = left + LIFT_SIDE
  const x1 = Math.max(x0, size.x - LIFT_SIDE)
  const top = Math.min(LIFT_TOP, size.y / 4)
  const bottom = Math.max(top, size.y - SIDE_BOTTOM)
  const insideX = pin.x >= x0 && pin.x <= x1
  const insideY = pin.y >= top && pin.y <= bottom
  if (insideX && insideY) return null
  const toX = insideX ? pin.x : left + (size.x - left) / 2
  const toY = insideY ? pin.y : (top + bottom) / 2
  return { dx: pin.x - toX, dy: pin.y - toY }
}

// ---- the saved view -----------------------------------------------------------------------------------------

export const VIEW_KEY = 'ir.map.view.v1'
/** South-west and north-east of Great Britain and Northern Ireland (D-UX-17). */
export const GB_BOUNDS: [[number, number], [number, number]] = [[49.9, -8.2], [60.9, 1.8]]
/** The map cannot be dragged far from Britain and Ireland, where the places and the overview map are (K7): the data's own box with room round it. */
export const MAX_PAN_BOUNDS: [[number, number], [number, number]] = [[47.5, -14], [63.5, 6]]

function outside(box: [[number, number], [number, number]], lat: number, lon: number): boolean {
  const [[s, w], [n, e]] = box
  return lat < s || lat > n || lon < w || lon > e
}

/**
 * A position the map cannot show (ux.md S-04, far from the places): the person is a long way from the places, so the
 * centre button shows the whole country with a note instead of going to them and following.
 */
export function outsideMapArea(lat: number, lon: number): boolean {
  return outside(MAX_PAN_BOUNDS, lat, lon)
}

/** A point outside the data's own box (the near Continent, the open sea): the empty map says where the places are (S-03). */
export function outsidePlacesArea(lat: number, lon: number): boolean {
  return outside(GB_BOUNDS, lat, lon)
}

/** The whole country, as at the first start: where a person far from the places is shown them. */
export const COUNTRY_VIEW = { kind: 'fit', bounds: GB_BOUNDS, padding: 16 } as const

export interface SavedView {
  lat: number
  lon: number
  zoom: number
}

/** A stored view, or null when it is not a view. */
export function readView(raw: unknown): SavedView | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { lat, lon, zoom } = raw as Record<string, unknown>
  if (typeof lat !== 'number' || typeof lon !== 'number' || typeof zoom !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(zoom)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || zoom < 0 || zoom > 22) return null
  return { lat, lon, zoom }
}

export type StartView =
  | { kind: 'view'; centre: [number, number]; zoom: number }
  | { kind: 'fit'; bounds: [[number, number], [number, number]]; padding: number }

/** Where the map opens: the saved view, else the whole of Great Britain and Northern Ireland with 16 px of padding. */
export function startView(saved: SavedView | null): StartView {
  return saved === null ? { kind: 'fit', bounds: GB_BOUNDS, padding: 16 } : { kind: 'view', centre: [saved.lat, saved.lon], zoom: saved.zoom }
}

/** Saves the view after it has been still for `delayMs`; only the latest is kept. */
export class ViewSaver {
  private pending: SavedView | null = null
  private timer: Cancel | null = null

  constructor(private readonly d: { clock: Clock; delayMs: number; save: (v: SavedView) => void }) {}

  changed(v: SavedView): void {
    this.pending = v
    this.timer?.()
    this.timer = this.d.clock.after(this.d.delayMs, () => this.flush())
  }

  /** Saves now whatever is waiting (the app going to the background). */
  flush(): void {
    this.timer?.()
    this.timer = null
    const v = this.pending
    this.pending = null
    if (v !== null) this.d.save(v)
  }
}

// ---- what is drawn, and in what order ----------------------------------------------------------------------

/** The place the card is open for: always drawn, even when a filter would hide it. */
export interface SelectedPin {
  row: number
  lat: number
  lon: number
  layer: number
  access: number
  tier: number
}

/** North to south so the southern pin lies on top, the selected place last; ties by row so draws never reorder. */
export function drawOrder(items: readonly MapItem[], selectedRow: number | null): MapItem[] {
  const key = (i: MapItem): number => (i.kind === 'place' ? i.row : i.id + 0.5)
  const isSel = (i: MapItem): boolean => selectedRow !== null && i.kind === 'place' && i.row === selectedRow
  return [...items].sort((a, b) => {
    const sa = isSel(a)
    const sb = isSel(b)
    if (sa !== sb) return sa ? 1 : -1
    return b.lat - a.lat || key(a) - key(b)
  })
}

/** The items with the selected place among them, added when the reply did not hold it. */
export function withSelected(items: MapItem[], sel: SelectedPin | null): MapItem[] {
  if (sel === null) return items
  if (items.some((i) => i.kind === 'place' && i.row === sel.row)) return items
  return [...items, { kind: 'place', lat: sel.lat, lon: sel.lon, row: sel.row, layer: sel.layer, access: sel.access, tier: sel.tier }]
}
