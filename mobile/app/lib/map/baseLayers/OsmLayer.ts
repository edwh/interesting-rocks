// The OpenStreetMap standard tiles over the overview, from zoom 10, only when online and switched on (architecture.md
// 9.5, brief E). Within the tile policy: the WebView's own HTTP cache, no prefetching, no offline store, no
// `no-cache`; the app token rides in the WebView's user agent (set natively). Tile errors while offline are ignored.
import L from 'leaflet'
import { MAP_ATTRIBUTION_HREF, MAP_ATTRIBUTION_TEXT } from '@rocks/core/credits'
import type { AttributionItem, BaseLayer } from './BaseLayer'

export const OSM_MIN_ZOOM = 10
export const OSM_MAX_ZOOM = 19
/**
 * While the map follows the person, tiles are asked for no finer than this zoom (a tile about 1.4 km across at 55 N).
 * The address of a tile is the area it covers, so a finer one asked for around a following map is the person's
 * position to a few tens of metres (REQ-14, decision I-18: the tile server may learn the area to about a mile, not
 * the spot). Closer than this the map shows the zoom-14 tiles enlarged. The privacy notice and the setting's hint
 * say what is still sent.
 */
export const OSM_FOLLOW_MAX_ZOOM = 14

export interface OsmDeps {
  /** `config.tileUrl`. An empty address means no online tiles. */
  tileUrl: string
  makeLayer?: (url: string, options: L.TileLayerOptions) => L.Layer
}

export class OsmLayer implements BaseLayer {
  readonly id = 'osm' as const
  private layer: L.Layer | null = null
  private state: 'ok' | 'failed' | 'off' = 'off'
  private following = false

  constructor(private readonly d: OsmDeps) {}

  async attach(map: L.Map): Promise<void> {
    if (this.d.tileUrl === '') {
      this.state = 'failed'
      throw new Error('no tile address is set')
    }
    this.layer?.remove()
    const make = this.d.makeLayer ?? ((url, o) => L.tileLayer(url, o))
    // updateWhenIdle and keepBuffer are Leaflet's defaults for a phone: tiles are asked for only where the view is.
    const layer = make(this.d.tileUrl, {
      minZoom: OSM_MIN_ZOOM,
      maxZoom: OSM_MAX_ZOOM,
      maxNativeZoom: this.following ? OSM_FOLLOW_MAX_ZOOM : OSM_MAX_ZOOM,
      attribution: '',
      crossOrigin: false,
    })
    // A tile that did not load (offline, a bad moment) is not worth a message: the overview shows through.
    layer.on?.('tileerror', () => undefined)
    layer.addTo(map)
    this.layer = layer
    this.state = 'ok'
  }

  /** True while the map follows the person: no tile finer than OSM_FOLLOW_MAX_ZOOM is asked for. Redraws what is shown. */
  setFollowing(on: boolean): void {
    if (this.following === on) return
    this.following = on
    const layer = this.layer as (L.Layer & { options?: L.TileLayerOptions; redraw?: () => unknown }) | null
    if (layer?.options === undefined) return
    layer.options.maxNativeZoom = on ? OSM_FOLLOW_MAX_ZOOM : OSM_MAX_ZOOM
    layer.redraw?.()
  }

  detach(): void {
    this.layer?.remove()
    this.layer = null
    this.state = 'off'
  }

  status(): 'ok' | 'failed' | 'off' {
    return this.state
  }

  attribution(): AttributionItem[] {
    return this.state === 'ok' ? [{ text: MAP_ATTRIBUTION_TEXT, href: MAP_ATTRIBUTION_HREF }] : []
  }
}
