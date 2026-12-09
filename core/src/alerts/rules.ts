// The small rules of the engine, each a pure function: eligibility (4.5), radius (4.6), quiet hours (4.8 rule Q)
// and ranking (4.4 step 15).
import type { Policy } from './policy'
import type { AlertPlace, AlertSettings, LayerInfo, MarksView, Nearness, PointRec } from './types'

/** The layer indexes of the chosen alert layers; keys that name no layer are ignored. */
export function alertLayerIndexes(settings: AlertSettings, layers: readonly LayerInfo[]): Set<number> {
  const keys = new Set(settings.layerKeys)
  const out = new Set<number>()
  for (const l of layers) if (keys.has(l.key)) out.add(l.idx)
  return out
}

export interface EligibilityContext {
  settings: AlertSettings
  alertLayers: ReadonlySet<number>
  marks: MarksView
}

/** Cheap eligibility, from the record and the marks only (no database read). */
export function eligible(rec: PointRec, ctx: EligibilityContext): boolean {
  if (rec.access === 3) return false
  if (ctx.marks.has('hidden', rec.n)) return false
  if (ctx.marks.has('visited', rec.n) && ctx.settings.onlyUnvisited) return false
  if (ctx.marks.has('wanted', rec.n)) return true
  const layerOn = ctx.alertLayers.has(rec.layer)
  const tierOk = rec.tier === 1 || !ctx.settings.highlightsOnly
  return layerOn && tierOk
}

/** The radius in metres at which a place is "near", for the person's nearness setting. */
export function radiusFor(layerKey: string, nearness: Nearness, approx: boolean, policy: Policy): number {
  const row = policy.radiusTable[nearness]
  const base = policy.largeLayerKeys.includes(layerKey) ? row.large : row.ordinary
  return base + (approx ? policy.approxExtraM : 0)
}

/** Whether a wall time falls in quiet hours (alerts.md 4.8 rule Q). */
export function isQuiet(wallMs: number, utcOffsetMin: number, quiet: { enabled: boolean; startMin: number; endMin: number }): boolean {
  if (!quiet.enabled || quiet.startMin === quiet.endMin) return false
  const local = ((((Math.floor(wallMs / 60000) + utcOffsetMin) % 1440) + 1440) % 1440)
  return quiet.startMin > quiet.endMin ? local >= quiet.startMin || local < quiet.endMin : quiet.startMin <= local && local < quiet.endMin
}

export interface Rankable {
  place: AlertPlace
  n: number
  tier: number
  curated: boolean
}

/** Wanted first, curated layer first, tier 1 before 2, nearer first, lower row number first. Returns a new list. */
export function rankPlaces<T extends Rankable>(places: readonly T[]): T[] {
  return [...places].sort(
    (a, b) =>
      Number(b.place.wanted) - Number(a.place.wanted) ||
      Number(b.curated) - Number(a.curated) ||
      a.tier - b.tier ||
      a.place.distanceM - b.place.distanceM ||
      a.n - b.n,
  )
}
