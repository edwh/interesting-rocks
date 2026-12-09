// One canvas for every pin and cluster above 300 items (architecture.md 9.1, 9.3). It does no deciding: the order,
// the looks and the hit rules come from rules.ts, pinLook.ts and hit.ts. Proved in the browser tests (BE-PERF-03).
import L from 'leaflet'
import type { MapItem } from './protocol'
import { drawOrder } from './rules'
import { SpriteCache, paintCluster } from './pinSprites'
import type { Palette } from './pinSprites'
import { variantFor } from './pinLook'
import type { LayerLook } from './pinLook'
import type { HitItem } from './hit'

export interface CanvasContext {
  looks: ReadonlyMap<number, LayerLook>
  visited: ReadonlySet<number>
  wanted: ReadonlySet<number>
  selectedRow: number | null
  palette: Palette
}

export class PinCanvasLayer {
  private canvas: HTMLCanvasElement | null = null
  private items: MapItem[] = []
  private ordered: MapItem[] = []
  private ctx: CanvasContext | null = null
  private readonly sprites = new SpriteCache()
  private dpr = 1
  /** The container pixels of what was drawn, in draw order, for hit-testing. */
  private hits: HitItem[] = []
  private readonly onMove = (): void => this.redraw()
  private readonly onZoomAnim = (e: L.ZoomAnimEvent): void => this.animateZoom(e)

  constructor(
    private readonly map: L.Map,
    private readonly paneName: string,
  ) {}

  get attached(): boolean {
    return this.canvas !== null
  }

  show(): void {
    if (this.canvas !== null) return
    const pane = this.map.getPane(this.paneName) as HTMLElement
    const canvas = L.DomUtil.create('canvas', 'ir-pin-canvas', pane) as HTMLCanvasElement
    canvas.setAttribute('aria-hidden', 'true')
    this.canvas = canvas
    this.map.on('move zoomend resize viewreset', this.onMove)
    if (this.map.options.zoomAnimation) this.map.on('zoomanim', this.onZoomAnim)
    this.redraw()
  }

  hide(): void {
    if (this.canvas === null) return
    this.map.off('move zoomend resize viewreset', this.onMove)
    this.map.off('zoomanim', this.onZoomAnim)
    this.canvas.remove()
    this.canvas = null
    this.hits = []
  }

  /** What to draw and how. Redraws at once when shown. */
  set(items: MapItem[], ctx: CanvasContext): void {
    this.items = items
    this.ctx = ctx
    if (ctx.palette !== undefined) this.sprites.setPalette(ctx.palette)
    this.ordered = drawOrder(items, ctx.selectedRow)
    this.redraw()
  }

  /** Items in container pixels in draw order. */
  hitItems(): HitItem[] {
    return this.hits
  }

  redraw(): void {
    const canvas = this.canvas
    const c = this.ctx
    if (canvas === null || c === null) return
    const size = this.map.getSize()
    const dpr = window.devicePixelRatio || 1
    if (dpr !== this.dpr) {
      this.dpr = dpr
      this.sprites.clear()
    }
    const w = Math.ceil(size.x * dpr)
    const h = Math.ceil(size.y * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      canvas.style.width = `${size.x}px`
      canvas.style.height = `${size.y}px`
    }
    L.DomUtil.setPosition(canvas, this.map.containerPointToLayerPoint([0, 0]))
    const g = canvas.getContext('2d')
    if (g === null) return
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, w, h)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const hits: HitItem[] = []
    for (const it of this.ordered) {
      const p = this.map.latLngToContainerPoint([it.lat, it.lon])
      if (p.x < -60 || p.y < -60 || p.x > size.x + 60 || p.y > size.y + 60) continue
      if (it.kind === 'cluster') {
        paintCluster(g, p.x, p.y, it.count, c.palette)
        hits.push({ kind: 'cluster', id: it.id, x: p.x, y: p.y })
        continue
      }
      const look = c.looks.get(it.layer)
      if (look !== undefined) {
        const selected = c.selectedRow === it.row
        const s = this.sprites.get(look, variantFor(it, c.visited, c.wanted), selected, dpr)
        if (s !== null) g.drawImage(s.canvas, p.x - s.half, p.y - s.half, s.half * 2, s.half * 2)
      }
      hits.push({ kind: 'place', row: it.row, x: p.x, y: p.y })
    }
    this.hits = hits
  }

  /** While Leaflet animates a zoom the canvas is scaled as a picture; it is drawn again when the zoom ends. */
  private animateZoom(e: L.ZoomAnimEvent): void {
    const canvas = this.canvas
    if (canvas === null) return
    const internals = this.map as unknown as { _latLngBoundsToNewLayerBounds(b: L.LatLngBounds, z: number, c: L.LatLng): L.Bounds }
    const scale = this.map.getZoomScale(e.zoom)
    const offset = internals._latLngBoundsToNewLayerBounds(this.map.getBounds(), e.zoom, e.center).min as L.Point
    L.DomUtil.setTransform(canvas, offset, scale)
  }

  get count(): number {
    return this.items.length
  }
}
