// What the place card shows, as data (ux.md S-08). Built from the database's card record, the layer and a few facts
// about the person (their own visit, the connection). The rules (order, links, last seen, sources) are core's
// `@rocks/core/places`; this file turns them into the words and links of the screen, so the component only draws.
import { fmtBearing, fmtDate, fmtDistance } from '@rocks/core/format'
import type { Units } from '@rocks/core/format'
import { bearingDegrees, distanceMetres } from '@rocks/core/geo'
import { accessKey, eyebrow, factRows, fromSociety, licenceUrl, photoCredit, photoUrl, placeUrl, societyId, societyRevised, withoutSociety } from '@rocks/core/places'
import type { FactRow, SourceRef } from '@rocks/core/places'
import type { PlaceCard } from '@rocks/core/ports'
import { t } from '@rocks/core/text'

/** The fields of a layer row the card reads. A `LayerRow` fits. */
export interface CardLayer {
  key: string
  name: string
  icon: string
  color: string
  attribution: string
  licence: string
  kinds: Readonly<Record<string, string>> | null
  urlPrefixes: Readonly<Record<string, string>> | null
}

export interface CardInput {
  card: PlaceCard
  layer: CardLayer
  /** The address the Geograph copies resolve against (the manifest's photo base). */
  photoBase: string
  /** The person's own visit, `YYYY-MM-DD`, or null. */
  visitedOn: string | null
  wanted: boolean
  currentYear: number
  /** The filters hide this place on the map (it was opened from a link or the list). */
  hiddenByFilters: boolean
  /** Photos load only when online (REQ-13). */
  online: boolean
}

export interface CreditPart {
  text: string
  /** Where the part links to, or null for plain text. */
  href: string | null
}
export interface CardPhoto {
  /** The address to load, or null offline. */
  url: string | null
  /** A larger copy for the viewer, when there is one (people's photos: the card loads the small copy). */
  fullUrl?: string
  alt: string
  credit: { text: string; parts: CreditPart[] }
  /** A photo a person sent (photos.md section 7): its key and author, for "Report this photo". Absent for the data's own. */
  people?: { key: string; author: string }
}

export type FactValue =
  | { type: 'text'; text: string }
  | { type: 'seen'; text: string; stale: boolean; staleText: string; link: { text: string; href: string } | null }
  | { type: 'coords'; text: string; copy: string }
  | { type: 'sources'; items: { text: string; href: string | null }[] }
export interface FactView {
  key: FactRow['key']
  label: string
  value: FactValue
}

export interface CardModel {
  id: string
  name: string
  eyebrow: { layerName: string; group: string | null; text: string; color: string; icon: string }
  placeLine: string | null
  about: string | null
  note: string | null
  hidden: boolean
  photos: CardPhoto[]
  facts: FactView[]
  /** "Data: …", the layer's credit; null for a record of the Milestone Society, which has `society` instead. */
  dataLine: string | null
  /** The Milestone Society's own credit, for its records: its number for this one, and when it revised its data. */
  society: { record: string; revised: string } | null
  /** The place's own page, when the Source row does not already link to it (Edward, 28 December 2026), else null. */
  moreUrl: string | null
  /** The words of the link that opens `moreUrl`: "More info", or "Photo on Geograph" when a photo's page is what opens. */
  moreLabel: string
  visited: { on: string; text: string } | null
  wanted: boolean
  access: 'open' | 'limited' | 'unknown' | 'gone'
  approx: boolean
  /** The place left the map in a data update: a short card from the phone's own copy (S-11). */
  removed: boolean
}

/** At most four photos on the card (S-08). */
const MAX_PHOTOS = 4

function accessText(key: 'open' | 'limited' | 'unknown' | 'gone'): string {
  switch (key) {
    case 'open':
      return t('filters.access_open')
    case 'limited':
      return t('filters.access_limited')
    case 'gone':
      return t('filters.access_gone')
    default:
      return t('filters.access_unknown')
  }
}

function sourceLabel(r: SourceRef): string {
  const id = r.id ?? ''
  switch (r.key) {
    case 'src.wikidata':
      return t('card.src.wikidata', { id })
    case 'src.osm':
      return t('card.src.osm')
    case 'src.commons':
      return t('card.src.commons')
    case 'src.geograph':
      return t('card.src.geograph')
    case 'src.openplaques':
      return t('card.src.openplaques')
    case 'src.nhle':
      return t('card.src.nhle', { id })
    case 'src.hes':
      return t('card.src.hes', { id })
    case 'src.cadw':
      return t('card.src.cadw', { id })
    case 'src.gcr':
      return t('card.src.gcr', { id })
    case 'src.lpo':
      return t('card.src.lpo', { id })
    case 'src.hand':
      return t('card.src.hand')
    default:
      return r.text ?? ''
  }
}

function hostText(host: 'geograph' | 'commons'): string {
  return host === 'geograph' ? t('card.host.geograph') : t('card.host.commons')
}

const MARK = '\u0000'

/** "Photo: {artist}, {licence}, via {host}" with the artist, licence and host as links (WEB-071). */
function creditOf(p: { artist: string; licence: string; page: string }): CardPhoto['credit'] {
  const c = photoCredit(p)
  const artist = c.artist || t('card.seen.unknown_who')
  return creditParts({ A: artist, L: c.licence, H: hostText(c.host) }, { A: c.artistHref, L: c.licenceHref, H: c.hostHref })
}

function creditParts(values: Record<'A' | 'L' | 'H', string>, hrefs: Record<'A' | 'L' | 'H', string | null>): CardPhoto['credit'] {
  // The catalogue line is filled with markers, then split on them, so the order of the three parts is the catalogue's.
  const line = t('card.credit', { artist: `${MARK}A${MARK}`, licence: `${MARK}L${MARK}`, host: `${MARK}H${MARK}` })
  const parts: CreditPart[] = []
  line.split(new RegExp(`${MARK}([ALH])${MARK}`)).forEach((piece, i) => {
    const k = piece as 'A' | 'L' | 'H'
    if (i % 2 === 1) parts.push({ text: values[k], href: hrefs[k] ?? null })
    else if (piece !== '') parts.push({ text: piece, href: null })
  })
  return { text: parts.map((x) => x.text).join(''), parts }
}

/** The licence code a photo record carries (`CC-BY-SA-4.0`) as the credit writes it ("CC BY-SA 4.0"). */
export function licenceName(code: string): string {
  const m = /^CC-(BY(?:-SA)?)-(\d\.\d)$/i.exec(code)
  return m ? `CC ${(m[1] as string).toUpperCase()} ${m[2]}` : code
}

/**
 * People's accepted photos for the card's photo block (photos.md section 7), after the data's own: the small copy on the card
 * and the display copy in the viewer, credited "Photo: {credit}, CC BY-SA 4.0, via Interesting Rocks": the name with no link,
 * the licence linked to its deed, the app linked to the rules (`rulesUrl`, the server's /rules; no link when there is none).
 */
export function peopleCardPhotos(
  list: readonly { key: string; url: string; thumbUrl: string; credit: string; licence: string; author: string }[],
  o: { placeName: string; rulesUrl: string | null },
): CardPhoto[] {
  return list.map((p) => {
    const licence = licenceName(p.licence)
    return {
      url: p.thumbUrl,
      fullUrl: p.url,
      alt: t('card.photo_alt', { name: o.placeName, artist: p.credit }),
      credit: creditParts({ A: p.credit, L: licence, H: t('card.host.app') }, { A: null, L: licenceUrl(licence), H: o.rulesUrl }),
      people: { key: p.key, author: p.author },
    }
  })
}

function factView(row: FactRow): FactView {
  switch (row.key) {
    case 'artist':
      return { key: row.key, label: t('card.fact.artist'), value: { type: 'text', text: row.value } }
    case 'author':
      return { key: row.key, label: t('card.fact.author'), value: { type: 'text', text: row.value } }
    case 'date':
      return { key: row.key, label: t('card.fact.date'), value: { type: 'text', text: row.value } }
    case 'grid':
      return { key: row.key, label: t('card.fact.grid'), value: { type: 'text', text: row.value } }
    case 'type':
      return {
        key: row.key,
        label: t('card.fact.type'),
        value: { type: 'text', text: row.count ? t('card.fact.type_n', { type: row.value, n: row.count }) : row.value },
      }
    case 'access':
      return { key: row.key, label: t('card.fact.access'), value: { type: 'text', text: accessText(row.value) } }
    case 'seen': {
      const s = row.value
      let text: string
      let link: { text: string; href: string } | null = null
      if (s.kind === 'you') text = t('card.seen.you', { date: fmtDate(s.date, 'short') })
      else if (s.kind === 'photo') {
        text = t('card.seen.photo', { date: fmtDate(s.date, 'short'), who: s.who ?? t('card.seen.unknown_who') })
        if (s.photoPage) link = { text: t('card.seen.photo_link'), href: s.photoPage }
      } else if (s.kind === 'osm') {
        text = t('card.seen.osm', { date: fmtDate(s.date, 'short') })
        link = { text: t('card.seen.osm_link'), href: s.href }
      } else text = t('card.seen.none')
      return {
        key: row.key,
        label: t('card.fact.seen'),
        value: { type: 'seen', text, stale: s.stale, staleText: t('card.seen.stale'), link },
      }
    }
    case 'latlon': {
      const coords = `${row.lat}, ${row.lon}`
      return {
        key: row.key,
        label: t('card.fact.latlon'),
        value: { type: 'coords', text: row.approx ? t('card.fact.approx', { coords }) : coords, copy: coords },
      }
    }
    case 'source':
      return {
        key: row.key,
        label: t('card.fact.source'),
        value: {
          type: 'sources',
          items: row.value.map((r) => {
            const label = sourceLabel(r)
            return { text: r.n > 1 ? t('card.src.repeat', { label, n: r.n }) : label, href: r.href }
          }),
        },
      }
  }
}

/** An address as two links to one page share it: no scheme, www, query, fragment or last slash. */
const samePage = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()

const GEOGRAPH_PHOTO = /^https?:\/\/(?:www\.)?geograph\.(?:org\.uk|ie)\/photo\/\d+/

/** Everything the card draws, in the website's order (WEB-070 to WEB-078). */
export function buildCard(i: CardInput): CardModel {
  const { place, detail } = i.card
  const photos = i.card.photos.slice(0, MAX_PHOTOS)
  const rows = factRows({
    place,
    detail,
    photos,
    layer: i.layer,
    visitedOn: i.visitedOn,
    currentYear: i.currentYear,
  })
  const eb = eyebrow(i.layer, detail)
  const page = placeUrl(i.layer, place, detail)
  const linked = rows.flatMap((r) => (r.key === 'source' ? r.value.flatMap((s) => (s.href === null ? [] : [samePage(s.href)])) : []))
  const moreUrl = page === null || linked.includes(samePage(page)) ? null : page
  const society = fromSociety(place.id) ? { record: societyId(place.id), revised: societyRevised(i.layer.attribution) } : null
  // The Society's sentence in a layer's credit is for its own records, which have their own credit.
  const attribution = withoutSociety(i.layer.attribution)
  return {
    id: place.id,
    name: place.name,
    eyebrow: {
      layerName: eb.layerName,
      group: eb.group,
      text: eb.group ? t('card.eyebrow', { layer: eb.layerName, group: eb.group }) : eb.layerName,
      color: i.layer.color,
      icon: i.layer.icon,
    },
    placeLine: place.place || null,
    about: detail?.about || null,
    note: detail?.note || null,
    hidden: i.hiddenByFilters,
    photos: photos.map((p) => ({
      url: i.online ? photoUrl(i.photoBase, p.src) : null,
      alt: t('card.photo_alt', { name: place.name, artist: p.artist }),
      credit: creditOf(p),
    })),
    facts: rows.map(factView),
    dataLine: society === null && attribution ? t('card.data', { attribution }) : null,
    society,
    moreUrl,
    moreLabel: GEOGRAPH_PHOTO.test(moreUrl ?? '') ? t('card.more_geograph') : t('card.more'),
    visited: i.visitedOn ? { on: i.visitedOn, text: t('card.visit.done', { date: fmtDate(i.visitedOn, 'short') }) } : null,
    wanted: i.wanted,
    access: accessKey(place.access) ?? 'unknown',
    approx: place.approx === 1,
    removed: false,
  }
}

/**
 * The short card of a saved place that a data update removed: its saved name and layer, the words
 * `card.removed`, and the two marks. No photos, facts or map actions (ux.md S-11).
 */
export function buildRemovedCard(o: {
  snap: { placeId: string; name: string; layer: string }
  layerName: string | null
  layerColor: string
  layerIcon: string
  visitedOn: string | null
  wanted: boolean
}): CardModel {
  return {
    id: o.snap.placeId,
    name: o.snap.name,
    eyebrow: { layerName: o.layerName ?? '', group: null, text: o.layerName ?? '', color: o.layerColor, icon: o.layerIcon },
    placeLine: null,
    about: null,
    note: null,
    hidden: false,
    photos: [],
    facts: [],
    dataLine: null,
    society: null,
    moreUrl: null,
    moreLabel: t('card.more'),
    visited: o.visitedOn ? { on: o.visitedOn, text: t('card.visit.done', { date: fmtDate(o.visitedOn, 'short') }) } : null,
    wanted: o.wanted,
    access: 'unknown',
    approx: false,
    removed: true,
  }
}

export interface DistanceChip {
  distanceM: number
  bearing: number
  /** "420 yd" */
  text: string
  /** "north-east" */
  direction: string
  /** "420 yd north-east", as shown on the chip. */
  label: string
  /** The name a screen reader gives the chip (card.distance_sr). */
  sr: string
}

/** How far and which way, for the Directions button; null with no position fix (S-08 "Directions"). */
export function distanceChip(
  fix: { lat: number; lon: number } | null,
  place: { lat5: number; lon5: number },
  units: Units,
): DistanceChip | null {
  if (!fix) return null
  const from = [fix.lat, fix.lon] as const
  const to = [place.lat5 / 1e5, place.lon5 / 1e5] as const
  const distanceM = distanceMetres(from, to)
  const bearing = bearingDegrees(from, to)
  const text = fmtDistance(distanceM, units)
  const direction = fmtBearing(bearing)
  return { distanceM, bearing, text, direction, label: `${text} ${direction}`, sr: t('card.distance_sr', { distance: text, direction }) }
}
