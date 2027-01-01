// The map that is in the app: all of Great Britain and Northern Ireland, with the walls, gates and paths you find a
// thing by, drawn on the phone with no connection. Should it not open, the small overview map is drawn in its place.
import type L from 'leaflet'
import { PMTiles } from 'pmtiles'
import { MAP_ATTRIBUTION_HREF, MAP_ATTRIBUTION_TEXT } from '@rocks/core/credits'
import type { AttributionItem, BaseLayer } from '../baseLayers/BaseLayer'
import { CutSource } from './cut'
import type { TileSource } from './cut'
import { PieceSource, infoProblem } from './pieces'
import type { MapInfo } from './pieces'
import { offlineStyle, sortFeature } from './style'
import type { Words } from './style'

const BASE_ZOOM = 12
const DETAIL_ZOOM = 14

export interface OpenMap {
  info: MapInfo
  base: PMTiles
  detail: PMTiles
}

const FOLDER = `${import.meta.env?.BASE_URL ?? '/'}offline-map/`

async function fetched(name: string): Promise<Response> {
  const res = await fetch(FOLDER + name)
  if (!res.ok) throw new Error(`${FOLDER}${name}: ${res.status}`)
  return res
}

/** Opens both archives and reads a tile of the base, so a damaged file fails here and not as a half-drawn map. */
export async function openMap(load: (name: string) => Promise<ArrayBuffer>, readInfo: () => Promise<unknown>): Promise<OpenMap> {
  const info = await readInfo()
  const problem = infoProblem(info)
  if (problem !== null) throw new Error(problem)
  const i = info as MapInfo
  const archive = (name: 'base' | 'detail') => new PMTiles(new PieceSource(name, i[name].bytes, i.pieceBytes, load))
  const map = { info: i, base: archive('base'), detail: archive('detail') }
  const [b, d] = await Promise.all([map.base.getHeader(), map.detail.getHeader()])
  if (b.maxZoom !== BASE_ZOOM || d.maxZoom !== DETAIL_ZOOM) throw new Error(`the map goes to zoom ${b.maxZoom} and ${d.maxZoom}, not ${BASE_ZOOM} and ${DETAIL_ZOOM}`)
  if ((await map.base.getZxy(0, 0, 0)) === undefined) throw new Error('the map has no tile at zoom 0')
  return map
}

let opened: Promise<OpenMap> | null = null

/** The app's own map, opened once and shared by the main map and the one of Which way? A failure is forgotten. */
export function openOfflineMap(): Promise<OpenMap> {
  if (opened !== null) return opened
  const attempt = openMap(
    async (name) => (await fetched(name)).arrayBuffer(),
    async () => {
      const text = await (await fetched('map.json')).text()
      // A page that is not there can come back as the app's own start page.
      if (!text.startsWith('{')) throw new Error('map.json is not there')
      return JSON.parse(text) as unknown
    },
  )
  opened = attempt
  attempt.catch(() => {
    if (opened === attempt) opened = null
  })
  return attempt
}

export interface OfflineDeps {
  open: () => Promise<OpenMap>
  words: Words
  /** Drawn when the offline map cannot be. */
  instead: BaseLayer
  log: (msg: string) => void
  makeLayer?: (map: OpenMap, words: Words) => Promise<L.Layer>
}

export async function makeOfflineLayer(map: OpenMap, words: Words): Promise<L.Layer> {
  // protomaps-leaflet reads Leaflet from the global `L`, as Leaflet 1.x plugins do.
  const leaflet = (await import('leaflet')).default
  const g = globalThis as { L?: unknown }
  g.L ??= leaflet
  const pm = await import('protomaps-leaflet')
  const layer = pm.leafletLayer({
    sources: {
      // The base is asked for to zoom 14 and CutSource makes what is past 12 from the tiles of 12.
      base: { url: map.base as never, maxDataZoom: DETAIL_ZOOM },
      detail: { url: map.detail as never, maxDataZoom: DETAIL_ZOOM },
    },
    attribution: '',
    maxZoom: 19,
    // Sharper than this cannot be seen, and costs an old phone a lot of memory.
    devicePixelRatio: Math.min(globalThis.devicePixelRatio || 1, 2),
    ...offlineStyle(pm, words),
  }) as unknown as L.Layer & {
    views: Map<string, { tileCache: { source: TileSource } }>
    renderTile: (coords: unknown, element: HTMLCanvasElement, ...rest: unknown[]) => Promise<void>
  }
  // A canvas is drawn by the graphics processor unless it is asked for this way first. In an Android WebView that is the
  // app's own drawing thread, and a screen of town streets, all at once after a jump, held it for seconds: the app was
  // reported as not responding (1 January 2027, on the emulator). So the page's process draws, and hands over pictures.
  const render = layer.renderTile.bind(layer)
  layer.renderTile = (coords, element, ...rest) => {
    element.getContext('2d', { willReadFrequently: true })
    return render(coords, element, ...rest)
  }
  for (const [name, zoom] of [['base', BASE_ZOOM], ['detail', DETAIL_ZOOM]] as const) {
    const cache = layer.views.get(name)?.tileCache
    if (cache === undefined) throw new Error('the map renderer has changed: it has no tile cache')
    cache.source = new CutSource(cache.source, zoom, sortFeature)
  }
  return layer
}

export class OfflineLayer implements BaseLayer {
  readonly id = 'overview' as const
  private layer: L.Layer | null = null
  private container: HTMLElement | null = null
  private instead = false

  constructor(private readonly d: OfflineDeps) {}

  async attach(map: L.Map): Promise<void> {
    try {
      const open = await this.d.open()
      const layer = await (this.d.makeLayer ?? makeOfflineLayer)(open, this.d.words)
      layer.addTo(map)
      this.layer = layer
      this.container = map.getContainer()
      this.container.setAttribute('data-base', 'offline')
    } catch (e) {
      this.d.log(`the offline map could not be opened, so the overview is drawn: ${e instanceof Error ? e.message : String(e)}`)
      this.instead = true
      await this.d.instead.attach(map)
    }
  }

  detach(): void {
    if (this.instead) this.d.instead.detach()
    this.instead = false
    this.layer?.remove()
    this.layer = null
    this.container?.removeAttribute('data-base')
    this.container = null
  }

  status(): 'ok' | 'failed' | 'off' {
    if (this.instead) return this.d.instead.status()
    return this.layer === null ? 'off' : 'ok'
  }

  attribution(): AttributionItem[] {
    if (this.instead) return this.d.instead.attribution()
    return this.layer === null ? [] : [{ text: MAP_ATTRIBUTION_TEXT, href: MAP_ATTRIBUTION_HREF }]
  }
}
