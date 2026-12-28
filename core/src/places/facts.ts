import { accessKey, type AccessCode, type AccessKey } from './access'
import { kindOf, type DeriveLayer } from './derive'
import { lastSeen, type LastSeen } from './seen'
import { fromSociety } from './society'
import { sourceRefs, type SourceRef } from './sources'

export interface FactsPlace {
  id: string
  /** The place's name, so that a type it already begins with is not said twice. */
  name?: string
  kind: string | null
  grade: string | null
  access: AccessCode
  approx: 0 | 1 | null
  lat5: number
  lon5: number
  seen: string | null
}

export interface FactsDetail {
  artist: string | null
  author: string | null
  year: string | null
  grid: string | null
  src: string | null
  wikidata: string | null
  seenBy: string | null
  itemCount: number | null
  groupName?: string | null
}

export interface FactsInput {
  place: FactsPlace
  detail: FactsDetail | null
  photos: readonly { date?: string | null; artist: string; page: string }[]
  layer: DeriveLayer & { name: string }
  /** The person's own visit, `YYYY-MM-DD`. */
  visitedOn: string | null
  /** This year, from the clock. */
  currentYear: number
}

/** One row of the card's facts table. The labels are the catalogue's `card.fact.<key>`; values are data. */
export type FactRow =
  | { key: 'artist' | 'author' | 'date' | 'grid'; value: string }
  | { key: 'type'; value: string; count: number | null }
  | { key: 'access'; value: AccessKey }
  | { key: 'seen'; value: LastSeen }
  | { key: 'latlon'; lat: string; lon: string; approx: boolean }
  | { key: 'source'; value: SourceRef[] }

/** A position as the website prints it: degrees with the digits they have, never more than five decimals. */
export function formatLatLon(lat5: number, lon5: number): { lat: string; lon: string } {
  return { lat: String(lat5 / 100_000), lon: String(lon5 / 100_000) }
}

/**
 * The facts of the place card in the website's order (WEB-074): Artist, Writer, Type, Date, Access, Last seen,
 * Grid ref, Lat long, Source. Each shows only when it has a value; Access, Last seen and Lat long always do, but for two:
 * the type is left out when the name begins with it ("Milestone, A56"), as on the website, and a record of the Milestone
 * Society with no other evidence has no Last seen, for its note says when the Society last recorded it.
 */
export function factRows(i: FactsInput): FactRow[] {
  const d = i.detail
  const rows: FactRow[] = []
  if (d?.artist) rows.push({ key: 'artist', value: d.artist })
  if (d?.author) rows.push({ key: 'author', value: d.author })
  const kind = kindOf(i.place, i.layer)
  const count = d?.itemCount != null && d.itemCount > 1 ? d.itemCount : null
  const named = kind !== null && (i.place.name ?? '').toLowerCase().startsWith(kind.toLowerCase())
  if (kind && (count !== null || !named)) rows.push({ key: 'type', value: kind, count })
  if (d?.year) rows.push({ key: 'date', value: d.year })
  rows.push({ key: 'access', value: accessKey(i.place.access) ?? 'unknown' })
  const seen = lastSeen({ seen: i.place.seen, seenBy: d?.seenBy ?? null, photos: i.photos, visitedOn: i.visitedOn, currentYear: i.currentYear })
  if (seen.kind !== 'none' || !fromSociety(i.place.id)) rows.push({ key: 'seen', value: seen })
  if (d?.grid) rows.push({ key: 'grid', value: d.grid })
  rows.push({ key: 'latlon', ...formatLatLon(i.place.lat5, i.place.lon5), approx: i.place.approx === 1 })
  const refs = sourceRefs(i.place, d)
  if (refs.length) rows.push({ key: 'source', value: refs })
  return rows
}

/**
 * The line above the name: the layer, and the group when it adds something, that is when it is neither the layer's
 * name (singular or plural) nor the artist (WEB-072). The dot before it takes the layer's colour.
 */
export function eyebrow(
  layer: { name: string },
  detail: { groupName?: string | null; artist?: string | null } | null,
): { layerName: string; group: string | null } {
  const g = detail?.groupName
  if (!g) return { layerName: layer.name, group: null }
  const lower = g.toLowerCase()
  const same = [layer.name, layer.name.replace(/s$/, '')].some((n) => n.toLowerCase() === lower)
  return { layerName: layer.name, group: same || g === detail?.artist ? null : g }
}
