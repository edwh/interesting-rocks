// What a pin or a cluster looks like, as data and markup (ux.md S-03 drawings, architecture.md 9.3). The same
// geometry from core serves the DOM markers (this file) and the canvas sprites (pinSprites.ts), so the two modes
// cannot drift apart. Pure.
import { glyphSvg, pinClasses, pinGeometry, pinVariant, clusterDiameter, fmtCount } from '@rocks/core/icons'
import type { PinBadge, PinGeometry, PinVariant } from '@rocks/core/icons'
import { t, tn } from '@rocks/core/text'

/** The parts of a layer row a pin needs: its colour, its glyph ink and its glyph name. */
export interface LayerLook {
  idx: number
  colour: string
  ink: string
  icon: string
}

export function layerLooks(rows: ReadonlyArray<{ idx: number; color: string; ink: string; icon: string }>): Map<number, LayerLook> {
  const out = new Map<number, LayerLook>()
  for (const r of rows) out.set(r.idx, { idx: r.idx, colour: r.color, ink: r.ink, icon: r.icon || 'star' })
  return out
}

/** The look of one place: access from the points file, the badges from the person's marks. No several-parts pin: the points file carries no part count. */
export function variantFor(p: { row: number; access: number }, visited: ReadonlySet<number>, wanted: ReadonlySet<number>): PinVariant {
  return pinVariant({ access: p.access, visited: visited.has(p.row), wanted: wanted.has(p.row) })
}

const SAFE_COLOUR = /^[#a-zA-Z0-9(),.%\s-]+$/

/** A colour from data, or `currentColor` when it holds anything that could leave the style attribute. */
function safeColour(c: string): string {
  return SAFE_COLOUR.test(c) ? c : 'currentColor'
}

/** The website's pin markup: classes of the variant, the layer colours as CSS variables, the glyph. */
export function pinHtml(look: LayerLook, v: PinVariant, selected: boolean): string {
  const cls = [...pinClasses(v), ...(selected ? ['selected'] : [])].join(' ')
  const size = pinGeometry(v, false).glyph.size
  return `<span class="${cls}" style="--c:${safeColour(look.colour)};--k:${safeColour(look.ink)}">${glyphSvg(look.icon, { size })}</span>`
}

/** A cluster disc as markup, with its size, for `L.divIcon`. */
export function clusterHtml(count: number): { html: string; size: number } {
  const size = clusterDiameter(count)
  return { html: `<span class="cluster" style="width:${size}px;height:${size}px">${fmtCount(count)}</span>`, size }
}

export function markerLabel(name: string, layerName: string): string {
  return t('map.pin_label', { name, layer: layerName })
}

export function clusterLabel(count: number): string {
  return tn('map.cluster_label', count, { n: fmtCount(count) })
}

/**
 * Where a badge's centre lies relative to the pin's centre. The website positions a badge against the inside of the
 * rim (`top: -6px; right: -7px`), so the offsets are added to the padding box.
 */
export function badgeCentre(g: PinGeometry, b: PinBadge): { cx: number; cy: number } {
  const r = g.diameter / 2
  const padStart = -r + g.rim.width
  const padEnd = r - g.rim.width
  const cy = padStart + b.top + b.size / 2
  // CSS `right: -7px` puts the right edge 7 px beyond the padding box; `left: -7px` puts the left edge 7 px before it.
  const cx = b.right !== undefined ? padEnd - b.right - b.size / 2 : padStart + (b.left ?? 0) + b.size / 2
  return { cx, cy }
}
