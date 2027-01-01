// Names along streets and streams, and road numbers. The renderer's own labels want a stretch that bends by less than
// four degrees, which few real streets have, so most went without a name (1 January 2027).
import type { Box, Feat, Pt } from './cut'

export interface Label {
  anchor: Pt
  bboxes: Box[]
  draw: (ctx: CanvasRenderingContext2D) => void
  deduplicationKey?: string
  deduplicationDistance?: number
}
export interface Layout {
  scratch: CanvasRenderingContext2D
  zoom: number
}

/** The most a name may bend along its street: past this the letters would leave the line. */
const MOST_BEND = Math.PI / 5
/** And the furthest the street may stray from the straight line the name is written on, in pixels. */
const MOST_STRAY = 5

export interface Stretch {
  a: { x: number; y: number }
  b: { x: number; y: number }
}

/** The straightest stretch of `need` pixels along a line, or null when every one bends too much. */
export function straightest(line: readonly { x: number; y: number }[], need: number): Stretch | null {
  const along = [0]
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1] as Pt
    const q = line[i] as Pt
    along.push((along[i - 1] as number) + Math.hypot(q.x - p.x, q.y - p.y))
  }
  const total = along[along.length - 1] as number
  if (total < need) return null
  const point = (d: number) => {
    let i = 1
    while (i < line.length - 1 && (along[i] as number) < d) i++
    const p = line[i - 1] as Pt
    const q = line[i] as Pt
    const len = (along[i] as number) - (along[i - 1] as number)
    const t = len === 0 ? 0 : (d - (along[i - 1] as number)) / len
    return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }
  }
  const middle = (total - need) / 2
  const step = Math.max(8, need / 6)
  let best: { s: Stretch; cost: number } | null = null
  for (let d = 0; d <= total - need; d += step) {
    const a = point(d)
    const b = point(d + need)
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len === 0) continue
    let stray = 0
    let bend = 0
    const way = Math.atan2(b.y - a.y, b.x - a.x)
    for (let i = 1; i < line.length; i++) {
      if ((along[i] as number) <= d || (along[i - 1] as number) >= d + need) continue
      const p = line[i - 1] as Pt
      const q = line[i] as Pt
      const turn = Math.abs(Math.atan2(q.y - p.y, q.x - p.x) - way)
      bend = Math.max(bend, Math.min(turn, 2 * Math.PI - turn))
      if ((along[i] as number) < d + need) stray = Math.max(stray, Math.abs((b.x - a.x) * (a.y - q.y) - (a.x - q.x) * (b.y - a.y)) / len)
    }
    if (bend > MOST_BEND || stray > MOST_STRAY) continue
    const cost = stray + (Math.abs(d - middle) / total) * 2
    if (best === null || cost < best.cost) best = { s: { a, b }, cost }
  }
  return best?.s ?? null
}

export interface NameStyle {
  font: string
  fill: string
  halo: string
  /** How far apart the same name may be written again, in pixels. */
  apart: number
  /** Pixels above the line; 0 writes on it. */
  above?: number
}

function pt(like: Pt, x: number, y: number): Pt {
  const p = like.clone()
  p.x = x
  p.y = y
  return p
}

export class AlongLine {
  constructor(
    private readonly s: NameStyle,
    private readonly text: (zoom: number, f: Feat) => string | undefined,
  ) {}

  place(layout: Layout, geom: Pt[][], f: Feat): Label[] | undefined {
    const name = this.text(layout.zoom, f)
    if (!name || name.length > 40) return undefined
    const { scratch } = layout
    scratch.font = this.s.font
    const width = scratch.measureText(name).width
    const out: Label[] = []
    for (const line of geom) {
      const s = straightest(line, width + 6)
      if (s === null) continue
      // Left to right, whichever way the street was drawn.
      const [a, b] = s.a.x <= s.b.x ? [s.a, s.b] : [s.b, s.a]
      const mx = (a.x + b.x) / 2
      const my = (a.y + b.y) / 2
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      const half = 7
      const bboxes: Box[] = []
      for (let d = -width / 2; d <= width / 2; d += half * 2) {
        const x = mx + Math.cos(angle) * d
        const y = my + Math.sin(angle) * d
        bboxes.push({ minX: x - half, minY: y - half, maxX: x + half, maxY: y + half })
      }
      out.push({
        anchor: pt(line[0] as Pt, mx, my),
        bboxes,
        deduplicationKey: name,
        deduplicationDistance: this.s.apart,
        draw: (ctx) => {
          ctx.globalAlpha = 1
          ctx.rotate(angle)
          ctx.font = this.s.font
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.lineJoin = 'round'
          ctx.lineWidth = 3
          ctx.strokeStyle = this.s.halo
          ctx.strokeText(name, 0, -(this.s.above ?? 0))
          ctx.fillStyle = this.s.fill
          ctx.fillText(name, 0, -(this.s.above ?? 0))
        },
      })
    }
    return out.length > 0 ? out : undefined
  }
}

/** A road's number in a small plate on the road. */
export class RoadNumber {
  constructor(private readonly s: { font: string; fill: string; plate: string; edge: string; apart: number }) {}

  place(layout: Layout, geom: Pt[][], f: Feat): Label[] | undefined {
    const ref = f.props.ref
    if (typeof ref !== 'string' || ref === '' || ref.length > 7) return undefined
    layout.scratch.font = this.s.font
    const w = layout.scratch.measureText(ref).width / 2 + 4
    const h = 7.5
    let longest: Pt[] = []
    for (const line of geom) if (line.length > longest.length) longest = line
    const mid = longest[Math.floor(longest.length / 2)]
    if (mid === undefined) return undefined
    return [
      {
        anchor: mid,
        bboxes: [{ minX: mid.x - w, minY: mid.y - h, maxX: mid.x + w, maxY: mid.y + h }],
        deduplicationKey: `no ${ref}`,
        deduplicationDistance: this.s.apart,
        draw: (ctx) => {
          ctx.globalAlpha = 1
          ctx.fillStyle = this.s.plate
          ctx.strokeStyle = this.s.edge
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.rect(-w, -h, w * 2, h * 2)
          ctx.fill()
          ctx.stroke()
          ctx.font = this.s.font
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = this.s.fill
          ctx.fillText(ref, 0, 0.5)
        },
      },
    ]
  }
}
