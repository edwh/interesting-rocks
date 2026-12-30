// The thank you for a correction that is on the map (ux.md S-13, decision I-97). Edward, 30 December 2026: "make sure
// corrections do get applied, and then once that's true, build something in the app so we notify them next time they open the
// app". Framework-free: what there is to say thank you for, and whether the server is worth asking. The reports store keeps it.
//
// The map on the website has a correction within a day; a phone gets new places with a new version of the app. So the note says
// the correction is on the map only when this phone's own record of the place has it.
import type { Report } from '@rocks/core/api'
import { distanceMetres } from '@rocks/core/geo'
import type { PlaceCard } from '@rocks/core/ports'
import { isReviewable } from '@rocks/core/reports'
import type { ReportItem } from './service'

/** The setting that lists the corrections already thanked for, as `<report id>:<part>`. */
export const THANKED_KEY = 'reports.thanked'
const THANKED_MAX = 500
/** Opening the app asks what became of the reports at most this often. */
export const THANKS_GAP_MS = 60 * 60_000
/** A pin this close to where the report put it has been moved there. */
const SAME_SPOT_M = 5

export interface Thanks {
  places: { placeId: string; name: string }[]
  /** This phone's map has every one of them. */
  here: boolean
  keys: string[]
}

const same = (a: string | null | undefined, b: string): boolean => (a ?? '').trim() === b.trim()

/** Whether this phone's record of the place says what the part of the report said. */
export function holds(part: string, r: Partial<Report>, card: PlaceCard | null): boolean {
  if (card === null) return false
  const { place, detail } = card
  if (part === 'gone') return place.access === 3
  if (part === 'access') return r.access !== undefined && place.access === (r.access === 'open' ? 0 : 1)
  if (part === 'position') return r.position !== undefined && distanceMetres([place.lat5 / 1e5, place.lon5 / 1e5], [r.position.lat, r.position.lon]) <= SAME_SPOT_M
  if (part === 'note') return r.note !== undefined && (detail.note ?? '').includes(r.note.trim())
  const d = r.details?.[Number(part.slice('detail:'.length))]
  switch (d?.field) {
    case 'name':
      return same(place.name, d.text)
    case 'kind':
      return same(place.kind, d.text)
    case 'year':
      return same(detail.year, d.text)
    case 'artist':
      return same(detail.artist, d.text)
    case 'description':
      return same(detail.about, d.text)
    default:
      return false
  }
}

/** The corrections on the map that this person has not been thanked for, newest first; null when there are none. */
export async function thanksFor(items: readonly ReportItem[], thanked: ReadonlySet<string>, card: (placeId: string) => Promise<PlaceCard | null>): Promise<Thanks | null> {
  const out: Thanks = { places: [], here: true, keys: [] }
  for (const i of items) {
    if (i.news?.status !== 'active') continue
    const live = i.news.parts.filter((p) => p.map === 'live' && !thanked.has(`${i.id}:${p.part}`))
    if (live.length === 0) continue
    const c = await card(i.placeId)
    if (!live.every((p) => holds(p.part, i.report, c))) out.here = false
    out.keys.push(...live.map((p) => `${i.id}:${p.part}`))
    if (!out.places.some((p) => p.placeId === i.placeId)) out.places.push({ placeId: i.placeId, name: c?.place.name ?? i.name })
  }
  return out.keys.length === 0 ? null : out
}

const says = (r: Partial<Report>): boolean => r.position !== undefined || r.access !== undefined || r.gone === true || (r.details?.length ?? 0) > 0 || (r.note ?? '') !== ''

/** Whether a sent report may have news worth a thank you: one still being checked, or accepted and not on the map yet. */
export function worthAsking(items: readonly ReportItem[]): boolean {
  return items.some((i) => {
    if (i.state !== 'sent' || !says(i.report)) return false
    if (i.news === null || i.news.maps !== true) return true
    return i.news.status === 'active' && i.news.parts.some((p) => p.map === 'due' || (isReviewable(p.part) && p.review === 'pending'))
  })
}

export function readThanked(text: string | null): string[] {
  try {
    const v = JSON.parse(text ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The list with these added, the oldest dropped past its bound. */
export const addThanked = (have: readonly string[], keys: readonly string[]): string => JSON.stringify([...new Set([...have, ...keys])].slice(-THANKED_MAX))
