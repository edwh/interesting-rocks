// Your places (ux.md S-11): the rows of the two lists, sorted, with the words for each row, and the line that says
// where the lists are kept. Pure: the page gives it the marks, the places still in the map and the position.
import { fmtDate, fmtDistance } from '@rocks/core/format'
import type { Units } from '@rocks/core/format'
import { distanceMetres } from '@rocks/core/geo'
import { t } from '@rocks/core/text'
import type { MarkEntry } from './marks'

/** The tabs: the two lists of marks, and the places the person added (new-places.md 2.1 b; only while there is one or places are on). */
export type YourList = 'visited' | 'wanted' | 'added'

export interface YourPlaceRow {
  id: string
  name: string
  layerKey: string
  /** "5 Dec 2026": the day visited, or the day added to the list. */
  dateText: string
  /** "Art · Rydal, Cumbria", or the removed tag. */
  subtitle: string
  removed: boolean
  distanceM: number | null
  /** "420 yd" with a fix, else "". */
  distanceText: string
}

export interface YourPlacesContext {
  /** Ids of the places the map still has; null while that is not known (nothing is called removed then). */
  present: ReadonlySet<string> | null
  /** The layer's name, or null for a layer the map no longer has. */
  layerName: (layerKey: string) => string | null
  /** The place's own line ("Rydal, Cumbria") for a place still in the map. */
  placeLine: (id: string) => string | null
  fix: { lat: number; lon: number } | null
  units: Units
}

function rowOf(id: string, e: MarkEntry, ctx: YourPlacesContext): YourPlaceRow {
  const removed = ctx.present !== null && !ctx.present.has(id)
  const layer = ctx.layerName(e.snap.layer)
  const line = removed ? null : ctx.placeLine(id)
  const subtitle = removed ? t('places.removed') : [layer, line].filter((x): x is string => !!x).join(' · ')
  const distanceM = ctx.fix ? distanceMetres([ctx.fix.lat, ctx.fix.lon], [e.snap.lat5 / 1e5, e.snap.lon5 / 1e5]) : null
  return {
    id,
    name: e.snap.name,
    layerKey: e.snap.layer,
    dateText: fmtDate(e.on, 'short'),
    subtitle,
    removed,
    distanceM,
    distanceText: distanceM === null ? '' : fmtDistance(distanceM, ctx.units),
  }
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The rows of one list. Visited: newest day first. Want to visit: nearest first when there is a position fix,
 * otherwise the newest addition first. Ties fall to the name and then the id, so the order never flickers.
 */
export function yourPlaceRows(list: YourList, entries: ReadonlyMap<string, MarkEntry>, ctx: YourPlacesContext): YourPlaceRow[] {
  const rows = [...entries].map(([id, e]) => ({ row: rowOf(id, e, ctx), on: e.on }))
  const nearest = list === 'wanted' && ctx.fix !== null
  rows.sort((a, b) => {
    if (nearest) {
      const d = (a.row.distanceM ?? 0) - (b.row.distanceM ?? 0)
      if (d !== 0) return d
    } else {
      const d = byText(b.on, a.on)
      if (d !== 0) return d
    }
    return byText(a.row.name, b.row.name) || byText(a.row.id, b.row.id)
  })
  return rows.map((r) => r.row)
}

/** Where the lists are kept (S-11): this phone, this phone and the account, or the account still to be told. */
export function keptLine(s: { signedIn: boolean; waiting: boolean }): string {
  if (!s.signedIn) return t('places.kept_local')
  return s.waiting ? t('places.kept_waiting') : t('places.kept_account')
}
