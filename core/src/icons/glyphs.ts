import { GLYPHS, type GlyphRole, type GlyphShape } from './glyph-data'
import layerGlyphs from './layer-glyphs.json' with { type: 'json' }

export { GLYPHS, type GlyphRole, type GlyphShape }

/**
 * The layers the app draws with another glyph than the one their data names, by layer key. The data's `icon` is what
 * versions before 0.3.2 draw, and they draw a name they do not know as a star: so a layer's drawing is changed here,
 * and its data is left naming the old one. The website reads the same file (site/scripts/prepare-data.mjs).
 */
export const LAYER_GLYPH: Readonly<Record<string, string>> = layerGlyphs

/** The glyph a layer is drawn with: the app's own choice for that layer, else the one its data names. */
export function layerGlyph(key: string, icon: string): string {
  return Object.hasOwn(LAYER_GLYPH, key) ? (LAYER_GLYPH[key] as string) : icon
}

/** The names of every glyph, in the order the website defined them. */
export function glyphNames(): string[] {
  return Object.keys(GLYPHS)
}

/** A glyph's shapes. An unknown name gives the star, as the website does (WEB-062). */
export function glyphFor(name: string): readonly GlyphShape[] {
  return GLYPHS[name] ?? (GLYPHS.star as readonly GlyphShape[])
}

export interface GlyphColours {
  /** The glyph colour. Left out, the markup says `currentColor` and takes the colour of the page. */
  ink?: string
  /** The layer colour that shows through as a cut-out. Left out, the markup says `var(--c, #000)`. */
  cut?: string
}

function paint(role: GlyphRole, c: GlyphColours): string {
  if (role === 'none') return 'none'
  return role === 'ink' ? (c.ink ?? 'currentColor') : (c.cut ?? 'var(--c, #000)')
}

function shapeSvg(s: GlyphShape, c: GlyphColours): string {
  const a: string[] = []
  const add = (k: string, v: string | number | undefined) => {
    if (v !== undefined) a.push(`${k}="${v}"`)
  }
  add('d', s.d)
  add('cx', s.cx)
  add('cy', s.cy)
  add('r', s.r)
  add('x', s.x)
  add('y', s.y)
  add('width', s.width)
  add('height', s.height)
  add('rx', s.rx)
  if (s.fill) add('fill', paint(s.fill, c))
  if (s.stroke) add('stroke', paint(s.stroke, c))
  add('stroke-width', s.strokeWidth)
  add('stroke-linecap', s.linecap)
  add('stroke-linejoin', s.linejoin)
  add('fill-rule', s.fillRule)
  return `<${s.tag} ${a.join(' ')}/>`
}

/** A glyph as an SVG string on the 12 by 12 grid, for the page (no colours given) or for a canvas (colours given). */
export function glyphSvg(name: string, o: GlyphColours & { size?: number } = {}): string {
  const size = o.size ?? 12
  const inner = glyphFor(name).map((s) => shapeSvg(s, o)).join('')
  return `<svg viewBox="0 0 12 12" width="${size}" height="${size}" aria-hidden="true">${inner}</svg>`
}
