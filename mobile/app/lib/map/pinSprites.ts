// Pins and clusters on a canvas (ux.md S-03 drawings, architecture.md 9.1 pinSprites). Each (layer, look) is drawn once
// to its own small canvas and then stamped for every place. The geometry comes from core (`pinGeometry`), so this file
// holds only the painting. It is proved in the browser tests: the happy-dom the unit tests run in has no 2D canvas.
import { clusterDiameter, fmtCount, glyphFor, pinGeometry, pinSpriteKey, SELECTED_PIN } from '@rocks/core/icons'
import type { GlyphShape, PinGeometry, PinVariant } from '@rocks/core/icons'
import { badgeCentre } from './pinLook'
import type { LayerLook } from './pinLook'

/** The colours the drawings take from the design tokens. */
export interface Palette {
  rim: string
  panel: string
  sand: string
  ink: string
  pinInk: string
  visitedBadge: string
  onVisitedBadge: string
  wanted: string
  onWanted: string
}

/** The light values of ux.md section A, used where a token cannot be read. */
export const LIGHT_PALETTE: Palette = {
  rim: '#ffffff',
  panel: '#f7f8f5',
  sand: '#a5442b',
  ink: '#1d2320',
  pinInk: '#ffffff',
  visitedBadge: '#1d2320',
  onVisitedBadge: '#ffffff',
  wanted: '#eda100',
  onWanted: '#1d2320',
}

const TOKEN: Record<keyof Palette, string> = {
  rim: '--pin-rim',
  panel: '--panel',
  sand: '--sand',
  ink: '--ink',
  pinInk: '--pin-ink',
  visitedBadge: '--visited-badge',
  onVisitedBadge: '--on-visited-badge',
  wanted: '--wanted',
  onWanted: '--on-wanted',
}

/** A palette from a function that reads a CSS variable by name; an empty answer takes the light value. */
export function paletteFrom(read: (name: string) => string): Palette {
  const out = { ...LIGHT_PALETTE }
  for (const k of Object.keys(TOKEN) as Array<keyof Palette>) {
    const v = read(TOKEN[k]).trim()
    if (v !== '') out[k] = v
  }
  return out
}

/** The palette of an element as the page styles it now (it follows the theme). */
export function readPalette(el: Element): Palette {
  const style = getComputedStyle(el)
  return paletteFrom((name) => style.getPropertyValue(name))
}

/** Half the side of the square a sprite is drawn in, in CSS pixels: room for the rings, the shadow, the badges and the selected ring. */
export function spriteHalf(g: PinGeometry, selected: boolean): number {
  const scale = selected ? SELECTED_PIN.scale : 1
  let reach = (g.diameter / 2) * scale + (selected ? SELECTED_PIN.ringWidth : 0)
  reach += g.rings.reduce((s, r) => s + r.width, 0)
  if (g.shadow) reach += g.shadow.blur + g.shadow.dy
  for (const b of g.badges) {
    const c = badgeCentre(g, b)
    reach = Math.max(reach, Math.max(Math.abs(c.cx), Math.abs(c.cy)) * scale + b.size / 2 + 1)
  }
  return Math.ceil(reach) + 1
}

export function spriteKey(layer: number, v: PinVariant, selected: boolean, dpr: number): string {
  return `${pinSpriteKey(layer, v, false)}${selected ? ':sel' : ''}@${dpr}`
}

function circle(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
}

function glyphPaint(role: GlyphShape['fill'], ink: string, cut: string): string | null {
  if (role === undefined || role === 'none') return null
  return role === 'ink' ? ink : cut
}

function drawGlyph(ctx: CanvasRenderingContext2D, name: string, size: number, ink: string, cut: string): void {
  ctx.save()
  ctx.translate(-size / 2, -size / 2)
  ctx.scale(size / 12, size / 12)
  for (const s of glyphFor(name)) {
    let path: Path2D
    if (s.tag === 'path') path = new Path2D(s.d)
    else {
      path = new Path2D()
      if (s.tag === 'circle') path.arc(s.cx ?? 0, s.cy ?? 0, s.r ?? 0, 0, Math.PI * 2)
      else path.roundRect(s.x ?? 0, s.y ?? 0, s.width ?? 0, s.height ?? 0, s.rx ?? 0)
    }
    const fill = glyphPaint(s.fill, ink, cut)
    if (fill !== null) {
      ctx.fillStyle = fill
      ctx.fill(path, s.fillRule ?? 'nonzero')
    }
    const stroke = glyphPaint(s.stroke, ink, cut)
    if (stroke !== null) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = s.strokeWidth ?? 1
      ctx.lineCap = s.linecap ?? 'butt'
      ctx.lineJoin = s.linejoin ?? 'miter'
      ctx.stroke(path)
    }
  }
  ctx.restore()
}

function colourOf(role: 'white' | 'layer' | 'panel' | 'ink', look: LayerLook, p: Palette): string {
  return role === 'layer' ? look.colour : role === 'white' ? p.rim : role === 'panel' ? p.panel : p.ink
}

/** Paints one pin with its centre at the origin of `ctx` (already scaled for the pixel ratio). */
function paintPin(ctx: CanvasRenderingContext2D, g: PinGeometry, look: LayerLook, p: Palette, selected: boolean): void {
  const scale = selected ? SELECTED_PIN.scale : 1
  ctx.save()
  ctx.scale(scale, scale)
  const r = g.diameter / 2
  if (selected) {
    ctx.save()
    circle(ctx, r + SELECTED_PIN.ringWidth / scale)
    ctx.fillStyle = p.sand
    ctx.fill()
    ctx.restore()
  }
  // the rings outside the rim, outermost first
  let reach = r
  const rings = g.rings.map((ring) => (reach += ring.width))
  for (let i = g.rings.length - 1; i >= 0; i--) {
    circle(ctx, rings[i] as number)
    ctx.fillStyle = colourOf((g.rings[i] as PinGeometry['rings'][number]).colour, look, p)
    ctx.fill()
  }
  // the disc, with its shadow
  if (g.shadow) {
    ctx.shadowColor = `rgba(0,0,0,${g.shadow.alpha})`
    ctx.shadowBlur = g.shadow.blur
    ctx.shadowOffsetY = g.shadow.dy
  }
  circle(ctx, r)
  ctx.fillStyle = g.rim.style === 'solid' ? colourOf(g.rim.colour, look, p) : colourOf('white', look, p)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
  if (g.rim.style === 'dashed') {
    ctx.save()
    circle(ctx, r - g.rim.width / 2)
    ctx.setLineDash([3, 2])
    ctx.lineWidth = g.rim.width
    ctx.strokeStyle = look.colour
    ctx.stroke()
    ctx.restore()
  }
  circle(ctx, r - g.rim.width)
  ctx.fillStyle = g.fill === 'layer' ? look.colour : colourOf('white', look, p)
  ctx.fill()
  const ink = g.glyph.colour === 'ink' ? look.ink || p.pinInk : look.colour
  drawGlyph(ctx, look.icon, g.glyph.size, ink, look.colour)
  for (const b of g.badges) {
    const c = badgeCentre(g, b)
    ctx.save()
    ctx.translate(c.cx, c.cy)
    circle(ctx, b.size / 2)
    ctx.fillStyle = p.rim
    ctx.fill()
    circle(ctx, b.size / 2 - b.ring)
    ctx.fillStyle = b.kind === 'visited' ? p.visitedBadge : p.wanted
    ctx.fill()
    ctx.fillStyle = b.kind === 'visited' ? p.onVisitedBadge : p.onWanted
    ctx.font = `700 9px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(b.kind === 'visited' ? '✓' : '★', 0, 0.5)
    ctx.restore()
  }
  ctx.restore()
}

/** A sprite: a canvas holding one pin and where its centre is, in CSS pixels. */
export interface Sprite {
  canvas: HTMLCanvasElement
  /** Half the side in CSS pixels; the centre of the pin is at (half, half). */
  half: number
}

/** Draws each (layer, look, selected) once. Dropped with `clear` when the theme or the pixel ratio changes. */
export class SpriteCache {
  private readonly sprites = new Map<string, Sprite>()

  constructor(
    private readonly makeCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
    private palette: Palette = LIGHT_PALETTE,
  ) {}

  setPalette(p: Palette): void {
    this.palette = p
    this.sprites.clear()
  }

  clear(): void {
    this.sprites.clear()
  }

  get(look: LayerLook, v: PinVariant, selected: boolean, dpr: number): Sprite | null {
    const key = spriteKey(look.idx, v, selected, dpr)
    const held = this.sprites.get(key)
    if (held) return held
    const g = pinGeometry(v, false)
    const half = spriteHalf(g, selected)
    const canvas = this.makeCanvas()
    canvas.width = Math.ceil(half * 2 * dpr)
    canvas.height = Math.ceil(half * 2 * dpr)
    const ctx = canvas.getContext('2d')
    if (ctx === null) return null
    ctx.scale(dpr, dpr)
    ctx.translate(half, half)
    paintPin(ctx, g, look, this.palette, selected)
    const s = { canvas, half }
    this.sprites.set(key, s)
    return s
  }
}

/** Paints a cluster disc centred at (x, y): panel fill, a 3 px sand border, the count in bold ink. */
export function paintCluster(ctx: CanvasRenderingContext2D, x: number, y: number, count: number, p: Palette): void {
  const d = clusterDiameter(count)
  ctx.save()
  ctx.translate(x, y)
  ctx.shadowColor = 'rgba(0,0,0,0.3)'
  ctx.shadowBlur = 4
  ctx.shadowOffsetY = 1
  circle(ctx, d / 2)
  ctx.fillStyle = p.sand
  ctx.fill()
  ctx.shadowColor = 'transparent'
  circle(ctx, d / 2 - 3)
  ctx.fillStyle = p.panel
  ctx.fill()
  ctx.fillStyle = p.ink
  ctx.font = '700 13px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(fmtCount(count), 0, 0.5)
  ctx.restore()
}
