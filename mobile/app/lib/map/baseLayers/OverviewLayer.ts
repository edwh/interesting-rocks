// The built-in overview map: a Protomaps extract of Great Britain and Northern Ireland to zoom 9, held whole in
// memory and drawn by protomaps-leaflet (architecture.md 9.5, data.md 12). The light flavour in both themes
// (D-UX-16). Anything that goes wrong becomes status 'failed' and the manager falls back to the plain background.
import type L from 'leaflet'
import { PMTiles } from 'pmtiles'
import { MAP_ATTRIBUTION_HREF, MAP_ATTRIBUTION_TEXT } from '@rocks/core/credits'
import type { AttributionItem, BaseLayer } from './BaseLayer'
import { MemorySource, checkOverviewHeader } from './memorySource'

export interface OverviewDeps {
  /** The whole file, by an ordinary fetch with no Range header. */
  load: () => Promise<ArrayBuffer>
  /** Makes the Leaflet layer. `onDrawError` is called when drawing throws. */
  makeLayer?: (source: PMTiles, flavor: string, onDrawError: (e: unknown) => void) => L.Layer | Promise<L.Layer>
  flavor?: string
  /** Told once when the layer fails after it was attached (a drawing error). */
  onFailed?: (e: unknown) => void
}

/** The water colour of the overview's 'light' flavour, which is also the `--map-sea` token (tokens.json). */
export const OVERVIEW_SEA = '#80deea'

/** protomaps-leaflet over the in-memory source, loaded when first needed (its code is 128 KB). */
export async function makeProtomapsLayer(source: PMTiles, flavor: string, onDrawError: (e: unknown) => void): Promise<L.Layer> {
  // protomaps-leaflet reads Leaflet from the global `L`, as Leaflet 1.x plugins do.
  const leaflet = (await import('leaflet')).default
  const g = globalThis as { L?: unknown }
  g.L ??= leaflet
  const { leafletLayer } = await import('protomaps-leaflet')
  // protomaps-leaflet carries its own copy of pmtiles; the class is the same shape, so the instance is handed over as is.
  const layer = leafletLayer({ url: source as never, flavor, maxDataZoom: 9, maxZoom: 19, attribution: '' }) as unknown as L.Layer & {
    renderTile: (...a: unknown[]) => Promise<void>
    backgroundColor?: string
  }
  // Every tile is filled with the flavour's background (a grey) before the land is drawn over it, so a tile the file
  // has no pictures for (north-east of Britain at the whole-country zoom) came out as a grey block. Filled with the
  // overview's own water colour instead, it reads as sea, as the map does outside the file's area (CU-BASE-22).
  layer.backgroundColor = OVERVIEW_SEA
  const render = layer.renderTile.bind(layer)
  layer.renderTile = async (...a: unknown[]) => {
    try {
      await render(...a)
    } catch (e) {
      onDrawError(e)
    }
  }
  return layer
}

export class OverviewLayer implements BaseLayer {
  readonly id = 'overview' as const
  private layer: L.Layer | null = null
  private container: HTMLElement | null = null
  private state: 'ok' | 'failed' | 'off' = 'off'
  private told = false

  constructor(private readonly d: OverviewDeps) {}

  async attach(map: L.Map): Promise<void> {
    try {
      const buf = await this.d.load()
      const check = checkOverviewHeader(buf)
      if (!check.ok) throw new Error(check.reason)
      const source = new PMTiles(new MemorySource(buf))
      // A damaged file fails here, with one read of the first tile, not as a half-drawn map.
      const first = await source.getZxy(0, 0, 0)
      if (first === undefined) throw new Error('the file has no tile at zoom 0')
      const make = this.d.makeLayer ?? makeProtomapsLayer
      const layer = await make(source, this.d.flavor ?? 'light', (e) => this.drawFailed(e))
      layer.addTo(map)
      this.layer = layer
      // Outside the file's tiles the map shows the sea's colour, not the plain background (the stylesheet reads this mark).
      this.container = map.getContainer()
      this.container.setAttribute('data-base', 'overview')
      this.state = 'ok'
    } catch (e) {
      this.state = 'failed'
      throw e
    }
  }

  detach(): void {
    this.layer?.remove()
    this.layer = null
    this.container?.removeAttribute('data-base')
    this.container = null
    if (this.state === 'ok') this.state = 'off'
  }

  status(): 'ok' | 'failed' | 'off' {
    return this.state
  }

  attribution(): AttributionItem[] {
    return this.state === 'ok' ? [{ text: MAP_ATTRIBUTION_TEXT, href: MAP_ATTRIBUTION_HREF }] : []
  }

  private drawFailed(e: unknown): void {
    if (this.state !== 'ok') return
    this.layer?.remove()
    this.layer = null
    this.container?.removeAttribute('data-base')
    this.container = null
    this.state = 'failed'
    if (!this.told) {
      this.told = true
      this.d.onFailed?.(e)
    }
  }
}
