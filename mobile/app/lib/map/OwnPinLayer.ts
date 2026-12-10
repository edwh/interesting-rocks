// The person's own places on the map (new-places.md section 2 step 6): square DOM markers on a pane of their own, above the
// public pins and below the position (z-index 640), never clustered and whatever the filters, each focusable and named
// place_mine.pin_label. What each looks like is decided by lib/places/look.ts; which are drawn by the store (only those the
// public data does not hold, so a place never has a square beside its ordinary pin). A marker is kept while its key is unchanged.
import L from 'leaflet'
import { PIN_HIT_TARGET_PX } from '@rocks/core/icons'

export interface OwnPin {
  clientId: string
  lat: number
  lon: number
  /** The square's markup (ownPinHtml). */
  html: string
  /** place_mine.pin_label. */
  label: string
}

/** The pane's z-index: above the public pins (600, 601), below the position (650). */
export const OWN_PANE_Z = 640

const keyOf = (p: OwnPin): string => `${p.clientId}|${p.lat}|${p.lon}|${p.label}|${p.html}`

export class OwnPinLayer {
  private readonly group: L.LayerGroup
  private readonly held = new Map<string, { marker: L.Marker; pin: OwnPin }>()

  constructor(
    private readonly map: L.Map,
    private readonly pane: string,
    private readonly onActivate: (clientId: string) => void,
  ) {
    this.group = L.layerGroup().addTo(map)
  }

  get count(): number {
    return this.held.size
  }

  /** The pins drawn now, for the test seam. */
  pins(): OwnPin[] {
    return [...this.held.values()].map((h) => h.pin)
  }

  /** Brings the markers in line with the pins. */
  set(pins: readonly OwnPin[]): void {
    const want = new Map(pins.map((p) => [keyOf(p), p]))
    for (const [k, h] of this.held) {
      if (want.has(k)) continue
      this.group.removeLayer(h.marker)
      this.held.delete(k)
    }
    for (const [k, p] of want) {
      if (this.held.has(k)) continue
      const marker = this.make(p)
      marker.addTo(this.group)
      this.held.set(k, { marker, pin: p })
    }
  }

  clear(): void {
    this.group.clearLayers()
    this.held.clear()
  }

  private make(p: OwnPin): L.Marker {
    const target = PIN_HIT_TARGET_PX
    const icon = L.divIcon({ className: 'ir-marker ir-own', html: p.html, iconSize: [target, target], iconAnchor: [target / 2, target / 2] })
    const marker = L.marker([p.lat, p.lon], { icon, pane: this.pane, keyboard: true, riseOnHover: false })
    marker.on('click', () => this.onActivate(p.clientId))
    marker.once('add', () => {
      const el = marker.getElement()
      if (el === undefined) return
      el.setAttribute('aria-label', p.label)
      el.setAttribute('title', p.label)
      el.setAttribute('role', 'button')
      el.setAttribute('data-testid', `own-pin-${p.clientId}`)
    })
    return marker
  }
}
