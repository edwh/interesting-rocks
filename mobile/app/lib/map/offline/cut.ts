// The full detail of the offline map is stored once, in tiles of zoom 12 (about 6 km across). Drawn as they are, every
// small square of the screen would look through all of it. So closer in, this hands the renderer tiles of zoom 13 and
// 14 cut from them, each with only what crosses it, and sorts every feature once into the layer its style uses.
export interface Pt {
  x: number
  y: number
  clone(): Pt
}
export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}
export interface Feat {
  props: Record<string, unknown>
  bbox: Box
  geomType: number
  geom: Pt[][]
  numVertices: number
}
export type Layers = Map<string, Feat[]>
export interface Zxy {
  z: number
  x: number
  y: number
}
export interface TileSource {
  get(c: Zxy, tileSize: number): Promise<Layers>
}

const POINT = 1
const LINE = 2
/** How far past its edge, in pixels, a cut tile keeps what it holds: wide enough for the widest road and its label. */
const MARGIN = 48
/** Zoom-12 tiles kept parsed. A screen touches at most four. */
const KEPT_TILES = 6

function at(p: Pt, x: number, y: number): Pt {
  const q = p.clone()
  q.x = x
  q.y = y
  return q
}

/** The parts of a line inside the square from lo to hi (the same both ways), moved by -dx, -dy. */
export function cutLine(line: readonly Pt[], lo: number, hi: number, dx: number, dy: number): Pt[][] {
  const out: Pt[][] = []
  let run: Pt[] = []
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as Pt
    const b = line[i] as Pt
    const ax = a.x - dx
    const ay = a.y - dy
    const vx = b.x - a.x
    const vy = b.y - a.y
    // Liang and Barsky: how far along the segment it comes in, and goes out.
    let t0 = 0
    let t1 = 1
    for (const [p, q] of [[-vx, ax - lo], [vx, hi - ax], [-vy, ay - lo], [vy, hi - ay]] as const) {
      if (p === 0) {
        if (q < 0) t1 = -1
      } else if (p < 0) t0 = Math.max(t0, q / p)
      else t1 = Math.min(t1, q / p)
    }
    if (t0 > t1) {
      if (run.length > 1) out.push(run)
      run = []
      continue
    }
    if (run.length === 0 || t0 > 0) {
      if (run.length > 1) out.push(run)
      run = [at(a, ax + vx * t0, ay + vy * t0)]
    }
    run.push(at(b, ax + vx * t1, ay + vy * t1))
    if (t1 < 1) {
      out.push(run)
      run = []
    }
  }
  if (run.length > 1) out.push(run)
  return out
}

/** A ring cut to the same square, one side after another (Sutherland and Hodgman). */
export function cutRing(ring: readonly Pt[], lo: number, hi: number, dx: number, dy: number): Pt[] {
  let pts = ring.map((p) => at(p, p.x - dx, p.y - dy))
  const sides: [(p: Pt) => boolean, 'x' | 'y', number][] = [
    [(p) => p.x >= lo, 'x', lo],
    [(p) => p.x <= hi, 'x', hi],
    [(p) => p.y >= lo, 'y', lo],
    [(p) => p.y <= hi, 'y', hi],
  ]
  for (const [inside, axis, v] of sides) {
    if (pts.length === 0) return pts
    const next: Pt[] = []
    let prev = pts[pts.length - 1] as Pt
    for (const p of pts) {
      if (inside(p) !== inside(prev)) {
        const t = (v - prev[axis]) / (p[axis] - prev[axis])
        next.push(at(p, prev.x + (p.x - prev.x) * t, prev.y + (p.y - prev.y) * t))
      }
      if (inside(p)) next.push(p)
      prev = p
    }
    pts = next
  }
  return pts
}

function boxOf(geom: readonly Pt[][]): Box {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const part of geom)
    for (const p of part) {
      if (p.x < b.minX) b.minX = p.x
      if (p.x > b.maxX) b.maxX = p.x
      if (p.y < b.minY) b.minY = p.y
      if (p.y > b.maxY) b.maxY = p.y
    }
  return b
}

/** What of a feature is in the square of `size` at dx, dy, or null. */
export function cutFeature(f: Feat, size: number, dx: number, dy: number): Feat | null {
  const lo = -MARGIN
  const hi = size + MARGIN
  const b = f.bbox
  if (b.maxX - dx < lo || b.minX - dx > hi || b.maxY - dy < lo || b.minY - dy > hi) return null
  let geom: Pt[][]
  if (f.geomType === POINT) {
    geom = f.geom.map((part) => part.filter((p) => p.x - dx >= lo && p.x - dx <= hi && p.y - dy >= lo && p.y - dy <= hi).map((p) => at(p, p.x - dx, p.y - dy)))
    geom = geom.filter((part) => part.length > 0)
  } else if (f.geomType === LINE) geom = f.geom.flatMap((part) => cutLine(part, lo, hi, dx, dy))
  else geom = f.geom.map((ring) => cutRing(ring, lo, hi, dx, dy)).filter((ring) => ring.length > 2)
  if (geom.length === 0) return null
  return { props: f.props, geomType: f.geomType, geom, bbox: boxOf(geom), numVertices: geom.reduce((n, part) => n + part.length, 0) }
}

export type Sorter = (layer: string, f: Feat) => string | null

export function sortLayers(raw: Layers, sorter: Sorter): Layers {
  const out: Layers = new Map()
  for (const [layer, feats] of raw)
    for (const f of feats) {
      const key = sorter(layer, f)
      if (key === null) continue
      const list = out.get(key)
      if (list) list.push(f)
      else out.set(key, [f])
    }
  return out
}

export class CutSource implements TileSource {
  private readonly parsed = new Map<string, Promise<Layers>>()

  constructor(
    private readonly inner: TileSource,
    private readonly storedZoom: number,
    private readonly sorter: Sorter,
  ) {}

  async get(c: Zxy, tileSize: number): Promise<Layers> {
    const up = c.z - this.storedZoom
    if (up <= 0) return sortLayers(await this.inner.get(c, tileSize), this.sorter)
    const n = 2 ** up
    const px = Math.floor(c.x / n)
    const py = Math.floor(c.y / n)
    const whole = await this.whole({ z: this.storedZoom, x: px, y: py }, tileSize * n)
    const out: Layers = new Map()
    for (const [layer, feats] of whole) {
      const mine: Feat[] = []
      for (const f of feats) {
        const g = cutFeature(f, tileSize, (c.x - px * n) * tileSize, (c.y - py * n) * tileSize)
        if (g !== null) mine.push(g)
      }
      if (mine.length > 0) out.set(layer, mine)
    }
    return out
  }

  private whole(c: Zxy, size: number): Promise<Layers> {
    const key = `${size}/${c.x}/${c.y}`
    const had = this.parsed.get(key)
    if (had !== undefined) {
      this.parsed.delete(key)
      this.parsed.set(key, had)
      return had
    }
    const made = this.inner.get(c, size).then((raw) => sortLayers(raw, this.sorter))
    this.parsed.set(key, made)
    made.catch(() => {
      if (this.parsed.get(key) === made) this.parsed.delete(key)
    })
    if (this.parsed.size > KEPT_TILES) this.parsed.delete(this.parsed.keys().next().value as string)
    return made
  }
}
