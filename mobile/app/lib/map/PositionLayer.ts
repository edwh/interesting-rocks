// My position on the map (architecture.md 9.6, ux.md S-03): a dot, an accuracy circle and a heading cone on panes
// above the pins, and the start point of Places near. The decisions (when the circle is drawn, how often it is
// redrawn) are in position.ts; this file only draws.
import L from 'leaflet'
import type { Fix } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { accuracyCircle } from './position'

export const CONE = { angleDeg: 40, lengthPx: 36 } as const
const CONE_BOX = CONE.lengthPx * 2

export function normaliseHeading(deg: number): number {
  return ((deg % 360) + 360) % 360
}

/** The cone as an SVG, pointing up from the centre of a 72 px square, turned by the heading. Colour is the sand token. */
export function coneMarkup(headingDeg: number): string {
  const c = CONE.lengthPx
  const half = (CONE.angleDeg / 2) * (Math.PI / 180)
  const x1 = +(c + c * Math.sin(-half)).toFixed(3)
  const x2 = +(c + c * Math.sin(half)).toFixed(3)
  const y = +(c - c * Math.cos(half)).toFixed(3)
  const d = `M${c} ${c} L${x1} ${y} A${c} ${c} 0 0 1 ${x2} ${y} Z`
  return `<svg class="ir-cone" viewBox="0 0 ${CONE_BOX} ${CONE_BOX}" width="${CONE_BOX}" height="${CONE_BOX}" aria-hidden="true" style="transform:rotate(${normaliseHeading(headingDeg)}deg)"><path d="${d}" fill="var(--sand)" fill-opacity="0.35"/></svg>`
}

/** The dot: a 16 px sand disc with a 3 px white rim (the look is in map.css). */
export function dotMarkup(accuracyM: number): string {
  const label = Number.isFinite(accuracyM) ? ` aria-label="${t('map.you', { n: Math.round(accuracyM) })}"` : ''
  return `<span class="ir-me"${label} role="img"></span>`
}

export class PositionLayer {
  private dot: L.Marker | null = null
  private cone: L.Marker | null = null
  private circle: L.Circle | null = null

  constructor(
    private readonly map: L.Map,
    private readonly pane: string,
  ) {}

  /** The dot and the accuracy circle for a fix (the controller rate-limits calls to once a second). */
  setFix(fix: Fix): void {
    const at: L.LatLngExpression = [fix.lat, fix.lon]
    const icon = L.divIcon({ className: 'ir-me-wrap', html: dotMarkup(fix.accuracyM), iconSize: [22, 22], iconAnchor: [11, 11] })
    if (this.dot === null) this.dot = L.marker(at, { icon, pane: this.pane, keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(this.map)
    else this.dot.setLatLng(at).setIcon(icon)
    this.drawCircle(fix)
    this.cone?.setLatLng(at)
  }

  /** Redraws the circle when the zoom changes, since whether it shows depends on its size on the screen. */
  refreshCircle(fix: Fix | null): void {
    if (fix !== null) this.drawCircle(fix)
  }

  private drawCircle(fix: Fix): void {
    const a = accuracyCircle(fix.accuracyM, fix.lat, this.map.getZoom())
    if (!a.show) {
      this.circle?.remove()
      this.circle = null
      return
    }
    if (this.circle === null) {
      this.circle = L.circle([fix.lat, fix.lon], { radius: a.radiusM, pane: this.pane, interactive: false, className: 'ir-accuracy' }).addTo(this.map)
    } else {
      this.circle.setLatLng([fix.lat, fix.lon]).setRadius(a.radiusM)
    }
  }

  /** The cone, or no cone for a null heading (the controller rate-limits calls to ten a second). */
  setHeading(fix: Fix | null, headingDeg: number | null): void {
    if (fix === null || headingDeg === null || !Number.isFinite(headingDeg)) {
      this.cone?.remove()
      this.cone = null
      return
    }
    const icon = L.divIcon({ className: 'ir-cone-wrap', html: coneMarkup(headingDeg), iconSize: [CONE_BOX, CONE_BOX], iconAnchor: [CONE.lengthPx, CONE.lengthPx] })
    if (this.cone === null) this.cone = L.marker([fix.lat, fix.lon], { icon, pane: this.pane, interactive: false, keyboard: false }).addTo(this.map)
    else this.cone.setIcon(icon)
  }

  clear(): void {
    this.dot?.remove()
    this.cone?.remove()
    this.circle?.remove()
    this.dot = this.cone = null
    this.circle = null
  }
}

/** The start point of Places near: a white-rimmed sand dot and the circle of the chosen distance (WEB-044). */
export class NearLayer {
  private dot: L.Marker | null = null
  private circle: L.Circle | null = null

  constructor(
    private readonly map: L.Map,
    private readonly pane: string,
  ) {}

  set(area: { centre: [number, number]; radiusM: number } | null): void {
    if (area === null) {
      this.clear()
      return
    }
    if (this.circle === null) this.circle = L.circle(area.centre, { radius: area.radiusM, pane: this.pane, interactive: false, className: 'ir-near' }).addTo(this.map)
    else this.circle.setLatLng(area.centre).setRadius(area.radiusM)
    const icon = L.divIcon({ className: 'ir-me-wrap', html: '<span class="ir-me ir-start" aria-hidden="true"></span>', iconSize: [22, 22], iconAnchor: [11, 11] })
    if (this.dot === null) this.dot = L.marker(area.centre, { icon, pane: this.pane, interactive: false, keyboard: false }).addTo(this.map)
    else this.dot.setLatLng(area.centre)
  }

  clear(): void {
    this.dot?.remove()
    this.circle?.remove()
    this.dot = null
    this.circle = null
  }
}
