// DOM markers for up to 300 items (architecture.md 9.1, 9.3): focusable, with a title and an aria-label, which is
// what keeps the map usable by keyboard and screen reader while it is sparse. A marker is kept while its key
// (diff.ts) is unchanged. No rules here: the looks come from pinLook.ts, the keys from diff.ts.
import L from 'leaflet'
import { PIN_HIT_TARGET_PX } from '@rocks/core/icons'
import type { MapItem } from './protocol'
import { clusterHtml, clusterLabel, markerLabel, pinHtml, variantFor } from './pinLook'
import type { LayerLook } from './pinLook'
import { diffKeys, markerKey } from './diff'

export interface DomContext {
  looks: ReadonlyMap<number, LayerLook>
  layerNames: ReadonlyMap<number, string>
  visited: ReadonlySet<number>
  wanted: ReadonlySet<number>
  selectedRow: number | null
  /** The name of a place, when held. */
  nameOf: (row: number) => string | undefined
}

export interface DomHandlers {
  /** A pin or cluster was activated. `point` is where, in container pixels, or null for the keyboard. */
  onActivate: (item: MapItem, point: L.Point | null) => void
}

interface Held {
  marker: L.Marker
  item: MapItem
}

export class PinDomLayer {
  private readonly group: L.LayerGroup
  private readonly held = new Map<string, Held>()
  private ctx: DomContext | null = null
  private shown = false

  constructor(
    private readonly map: L.Map,
    private readonly pane: string,
    private readonly handlers: DomHandlers,
  ) {
    this.group = L.layerGroup()
  }

  show(): void {
    if (this.shown) return
    this.shown = true
    this.group.addTo(this.map)
  }

  hide(): void {
    if (!this.shown) return
    this.shown = false
    this.group.clearLayers()
    this.held.clear()
    this.group.remove()
  }

  get count(): number {
    return this.held.size
  }

  /** Brings the markers in line with the items. */
  set(items: MapItem[], ctx: DomContext): void {
    this.ctx = ctx
    const keyed = new Map<string, MapItem>()
    for (const i of items) keyed.set(markerKey(i, ctx.visited, ctx.wanted, ctx.selectedRow), i)
    const d = diffKeys(this.held.keys(), keyed.keys())
    for (const k of d.remove) {
      this.group.removeLayer((this.held.get(k) as Held).marker)
      this.held.delete(k)
    }
    for (const k of d.add) {
      const item = keyed.get(k) as MapItem
      const marker = this.makeMarker(item, ctx)
      if (marker === null) continue
      marker.addTo(this.group)
      this.held.set(k, { marker, item })
    }
  }

  /** Names that arrived late: the marker's title and label are filled in. */
  refreshLabels(rows: readonly number[]): void {
    const ctx = this.ctx
    if (ctx === null) return
    const want = new Set(rows)
    for (const h of this.held.values()) {
      if (h.item.kind === 'place' && want.has(h.item.row)) this.label(h.marker, h.item, ctx)
    }
  }

  private makeMarker(item: MapItem, ctx: DomContext): L.Marker | null {
    const target = PIN_HIT_TARGET_PX
    let html: string
    if (item.kind === 'cluster') {
      html = clusterHtml(item.count).html
    } else {
      const look = ctx.looks.get(item.layer)
      if (look === undefined) return null
      html = pinHtml(look, variantFor(item, ctx.visited, ctx.wanted), ctx.selectedRow === item.row)
    }
    const icon = L.divIcon({ className: 'ir-marker', html, iconSize: [target, target], iconAnchor: [target / 2, target / 2] })
    const marker = L.marker([item.lat, item.lon], {
      icon,
      pane: this.pane,
      keyboard: true,
      riseOnHover: false,
      zIndexOffset: item.kind === 'place' && ctx.selectedRow === item.row ? 1000 : 0,
    })
    marker.on('click', (e: L.LeafletMouseEvent) => {
      const fromKeyboard = typeof KeyboardEvent !== 'undefined' && e.originalEvent instanceof KeyboardEvent
      this.handlers.onActivate(item, fromKeyboard || e.containerPoint === undefined ? null : e.containerPoint)
    })
    marker.once('add', () => this.label(marker, item, ctx))
    return marker
  }

  private label(marker: L.Marker, item: MapItem, ctx: DomContext): void {
    const el = marker.getElement()
    if (el === undefined) return
    let text: string
    if (item.kind === 'cluster') text = clusterLabel(item.count)
    else {
      const name = ctx.nameOf(item.row)
      const layer = ctx.layerNames.get(item.layer) ?? ''
      text = name === undefined ? layer : markerLabel(name, layer)
    }
    el.setAttribute('aria-label', text)
    el.setAttribute('title', text)
    el.setAttribute('role', 'button')
  }
}
