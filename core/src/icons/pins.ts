import { accessKey, type AccessKey } from '../places/access'

/** From this zoom every pin stands alone (WEB-063). */
export const DISABLE_CLUSTERING_ZOOM = 14
/** Pins closer than this many pixels gather into a cluster (WEB-063). */
export const CLUSTER_RADIUS_PX = 44
/** A pin's tap target, whatever its drawn size (S-03). */
export const PIN_HIT_TARGET_PX = 48
/** The selected pin is drawn this much larger inside a 3 px ring (S-03). */
export const SELECTED_PIN = { scale: 1.3, ringWidth: 3 } as const

export interface PinVariant {
  access: AccessKey
  multi: boolean
  visited: boolean
  wanted: boolean
}

/** Which look a place's pin has. Access `unknown` has no special look of its own (D-UX-15) but is kept apart so a later one is easy. */
export function pinVariant(p: { access: number; count?: number | null; visited?: boolean; wanted?: boolean }): PinVariant {
  return {
    access: accessKey(p.access) ?? 'unknown',
    multi: p.count != null && p.count > 1,
    visited: !!p.visited,
    wanted: !!p.wanted,
  }
}

/** The classes the website puts on a pin: `pin`, the access, then `multi`, `visited` and `wanted` as they apply. */
export function pinClasses(v: PinVariant): string[] {
  return ['pin', v.access, ...(v.multi ? ['multi'] : []), ...(v.visited ? ['visited'] : []), ...(v.wanted ? ['wanted'] : [])]
}

/** The key a sprite cache uses: one bitmap per layer and variant (WEB-060). */
export function pinSpriteKey(layerIdx: number, v: PinVariant, mini: boolean): string {
  return `${layerIdx}:${pinClasses(v).slice(1).join('.')}${mini ? ':mini' : ''}`
}

/** Colour roles: the layer's colour or glyph ink come from the manifest, the others from the design tokens. */
export type PinColour = 'white' | 'layer' | 'panel' | 'ink'

export interface PinBadge {
  kind: 'visited' | 'wanted'
  size: number
  top: number
  right?: number
  left?: number
  fill: string
  glyph: string
  ring: number
}

export interface PinGeometry {
  /** The whole disc, rim included. */
  diameter: number
  hitTarget: number
  rim: { width: number; style: 'solid' | 'dashed'; colour: PinColour }
  /** 'layer' is the layer's colour; 'white' is a gone pin. */
  fill: 'layer' | 'white'
  glyph: { size: number; colour: 'ink' | 'layer' }
  /** Rings drawn outside the rim, innermost first. */
  rings: { width: number; colour: PinColour }[]
  shadow: { dy: number; blur: number; alpha: number } | null
  badges: PinBadge[]
}

const VISITED_BADGE: PinBadge = { kind: 'visited', size: 13, top: -6, right: -7, fill: '#1d2320', glyph: '#ffffff', ring: 1.5 }
const WANTED_BADGE: PinBadge = { kind: 'wanted', size: 13, top: -7, left: -7, fill: '#eda100', glyph: '#1d2320', ring: 1.5 }

/**
 * The drawing of a pin in CSS pixels (WEB-060, WEB-061, S-03): a 20 px disc (24 px for several parts, 16 px as a mini
 * pin) with a white rim; limited has a second ring in the layer colour; gone is white with a dashed layer-colour
 * border; visited and wanted add badges, which a mini pin leaves out. Offsets of badges are as CSS gives them,
 * inside the rim.
 */
export function pinGeometry(v: PinVariant, mini: boolean): PinGeometry {
  const gone = v.access === 'gone'
  const limited = v.access === 'limited'
  const rimWidth = mini ? 1.5 : 2
  const badges: PinBadge[] = []
  if (!mini && v.visited) badges.push(VISITED_BADGE)
  if (!mini && v.wanted) badges.push(WANTED_BADGE)
  return {
    diameter: mini ? 16 : v.multi ? 24 : 20,
    hitTarget: PIN_HIT_TARGET_PX,
    rim: gone ? { width: rimWidth, style: 'dashed', colour: 'layer' } : { width: rimWidth, style: 'solid', colour: 'white' },
    fill: gone ? 'white' : 'layer',
    glyph: { size: mini ? 9 : 11, colour: gone ? 'layer' : 'ink' },
    rings: limited
      ? mini
        ? [{ width: 1.5, colour: 'panel' }, { width: 1.5, colour: 'layer' }]
        : [{ width: 2, colour: 'white' }, { width: 2, colour: 'layer' }]
      : [],
    shadow: mini ? null : limited ? { dy: 1, blur: 5, alpha: 0.4 } : { dy: 1, blur: 3, alpha: 0.45 },
    badges,
  }
}

/** A cluster's diameter in pixels: 30 under 10 places, 36 under 100, 42 under 1,000, else 48 (WEB-063). */
export function clusterDiameter(n: number): number {
  return n < 10 ? 30 : n < 100 ? 36 : n < 1000 ? 42 : 48
}

/** The number inside a cluster: thousands separators, and from 10,000 in thousands, "33k" (S-03). */
export function fmtCount(n: number): string {
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
