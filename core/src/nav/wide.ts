// The wide layout (ux.md 1.5): one rule, from the size of the app's own window, never from the kind of device. A
// window at least WIDE_MIN_WIDTH CSS px wide is wide, whatever its height: an iPad, a tablet, a desktop browser, and
// a phone held sideways. An iPad sharing its screen with another app at half or a third, and every phone held
// upright, are narrow and keep the phone layout unchanged. On a wide window the sheets become panels beside the map,
// the menu a drawer, and the Welcome sheet a column; the back order and the layer stack do not change.
import { LAYER, LAYER_KIND } from './layers'
import type { LayerKind } from './layers'

/** The narrowest window that is wide: a side panel and a usable strip of map side by side (an iPad mini upright is 744). */
export const WIDE_MIN_WIDTH = 720
/** The width of a side panel, in CSS px, inside the left safe area: a phone's width, which every sheet is made for. */
export const SIDE_PANEL_WIDTH = 384
/** The width of the menu drawer, in CSS px, inside the left safe area. */
export const DRAWER_WIDTH = 320

/**
 * What a layer is drawn as. `sheet`: across the bottom of the screen (the phone). `side`: a panel of the side panel's
 * width at the left, the map usable beside it, not modal. `drawer`: the menu at the left, modal. `column`: a card of
 * readable width in the middle, modal. `full`, `bar`, `dialog`: as on the phone.
 */
export type LayerShape = 'sheet' | 'side' | 'drawer' | 'column' | 'full' | 'bar' | 'dialog'

/** What each sheet becomes on a wide window. The full-height layers, the bar and the dialog keep their shape. */
const WIDE_SHEET: Readonly<Partial<Record<LayerKind, LayerShape>>> = {
  [LAYER.CARD]: 'side',
  [LAYER.LIST]: 'side',
  [LAYER.FILTERS]: 'side',
  [LAYER.CHOOSER]: 'side',
  [LAYER.MENU]: 'drawer',
  [LAYER.WELCOME]: 'column',
}

export interface WindowSize {
  width: number
  height: number
}

/** The rule: wide from WIDE_MIN_WIDTH CSS px of window width up, whatever the height. */
export function isWide(size: WindowSize): boolean {
  return Number.isFinite(size.width) && size.width >= WIDE_MIN_WIDTH
}

/** The shape a layer of this kind is drawn in. A kind that is not a layer is a sheet, as before. */
export function layerShape(kind: string, wide: boolean): LayerShape {
  const style = LAYER_KIND[kind as LayerKind]
  if (style === undefined) return 'sheet'
  if (style !== 'sheet') return style
  return wide ? (WIDE_SHEET[kind as LayerKind] ?? 'sheet') : 'sheet'
}

/**
 * A side panel is showing at the left of the map: the map's controls, the search bar and the pins brought into view
 * keep clear of it. Not while a position is being picked (the card is hidden then and the whole map is used).
 */
export function sidePanelOpen(kinds: readonly string[], wide: boolean): boolean {
  if (!wide || kinds.includes(LAYER.PICK)) return false
  return kinds.some((k) => layerShape(k, true) === 'side')
}
