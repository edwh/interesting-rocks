// The words of an alert (alerts.md 6.3). British English, no emoji, no exclamation marks. The native side builds
// the same strings in Texts.kt; both are tested against the same traces.
import { compassWord, roundHalfUp } from './geo'
import { creditFor } from './credit'
import { POLICY } from './policy'
import type { AlertModel, AlertPhoto, AlertPlace } from './types'

type Units = 'mi' | 'km'

const TITLE_MAX = 60
const LINE_MAX = 80
const RIGHT_HERE_UNDER_M = 15
const YARDS_PER_METRE = 1.09361
const METRES_PER_MILE = 1609.344
const HALF_MILE_YARDS = 880

/** Cuts text longer than `max` to `max` characters, the last being an ellipsis. */
export function cut(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1) + '…'
}

/** The distance phrase for a distance in whole metres. */
export function distancePhrase(m: number, units: Units): string {
  if (m < RIGHT_HERE_UNDER_M) return 'right here'
  if (units === 'mi') return `about ${roundHalfUp((m * YARDS_PER_METRE) / 10) * 10} yards`
  return `about ${roundHalfUp(m / 10) * 10} m`
}

/** The distance phrase and the compass word, or "right here" alone. */
export function placePhrase(m: number, bearingDeg: number, units: Units): string {
  const d = distancePhrase(m, units)
  return m < RIGHT_HERE_UNDER_M ? d : `${d} ${compassWord(bearingDeg)}`
}

/**
 * How far and which way for a place that may be a mile off: yards to half a mile, then tenths of a mile; metres to a
 * kilometre, then tenths. Without the "about" of an alert, for the running notice has one short line for it.
 */
export function farPhrase(m: number, bearingDeg: number, units: Units): string {
  if (m < RIGHT_HERE_UNDER_M) return 'right here'
  let far: string
  if (units === 'mi') {
    const yards = roundHalfUp((m * YARDS_PER_METRE) / 10) * 10
    far = yards < HALF_MILE_YARDS ? `${yards} yards` : tenths(m / METRES_PER_MILE, 'mile', 'miles')
  } else {
    const metres = roundHalfUp(m / 10) * 10
    far = metres < 1000 ? `${metres} m` : tenths(m / 1000, 'km', 'km')
  }
  return `${far} ${compassWord(bearingDeg)}`
}

/** "0.6 miles", "1 mile", "1.2 km": one decimal, none for a whole number. */
function tenths(x: number, one: string, many: string): string {
  const t = roundHalfUp(x * 10)
  return `${t / 10} ${t === 10 ? one : many}`
}

/**
 * How far a distance in metres is from the nearest point at which the shown distance would change (a text boundary
 * lies halfway between two whole metres). Infinity when no boundary is next to it. The margin rule of the trace
 * fixtures (alerts.md 4.9) needs this to keep a fixture's distance clear of a rounding boundary.
 */
export function textMargin(d: number, units: Units): number {
  const m0 = roundHalfUp(d)
  const here = distancePhrase(m0, units)
  let best = Infinity
  if (distancePhrase(m0 - 1, units) !== here) best = Math.min(best, Math.abs(d - (m0 - 0.5)))
  if (distancePhrase(m0 + 1, units) !== here) best = Math.min(best, Math.abs(d - (m0 + 0.5)))
  return best
}

/** The model for a ranked list of places (lead first); `places` of the model holds at most 12, `total` all of them. */
export function buildAlertModel(ranked: readonly AlertPlace[], units: Units, photo: AlertPhoto | null, pictures: boolean): AlertModel {
  const lead = ranked[0]
  if (!lead) throw new Error('an alert needs at least one place')
  const total = ranked.length
  const places = ranked.slice(0, POLICY.maxPlacesInModel)

  if (total === 1) {
    const where = placePhrase(lead.distanceM, lead.bearingDeg, units)
    const text = `${lead.layerName}, ${where}`
    const big = [text]
    if (lead.kind !== null && lead.kind !== '' && lead.kind !== lead.layerName) big.push(lead.kind)
    if (lead.approx) big.push('The position is approximate, so look around.')
    if (lead.wanted) big.push('On your list.')
    const credit = pictures && photo ? creditFor(photo) : null
    return {
      kind: 'single',
      places,
      total,
      title: cut(lead.name, TITLE_MAX),
      text,
      bigText: big.join('\n'),
      lines: [],
      more: null,
      photo: credit && photo ? { src: photo.src, page: photo.page, licence: credit.licence, artist: credit.artist } : null,
      credit: credit ? credit.text : null,
    }
  }

  const second = ranked[1] as AlertPlace
  const text = total === 2 ? `${lead.name} and ${second.name}` : `${lead.name} and ${total - 1} more`
  const lines = ranked
    .slice(0, POLICY.maxLines)
    .map((p) => cut(`${p.name}, ${p.layerName}, ${placePhrase(p.distanceM, p.bearingDeg, units)}`, LINE_MAX))
  return {
    kind: 'cluster',
    places,
    total,
    title: `${total} places near you`,
    text,
    bigText: null,
    lines,
    more: total > POLICY.maxLines ? `+${total - POLICY.maxLines} more` : null,
    photo: null,
    credit: null,
  }
}

/** What a lock screen shows when the person has chosen not to show names on it. */
export const LOCK_SCREEN_PUBLIC = { title: 'A place is near you', text: 'Unlock your phone to see which.' } as const

/** The nearest place watched, and how far and which way it is. */
export interface Nearest {
  id: string
  name: string
  distanceM: number
  bearingDeg: number
}

export type StatusSituation =
  | { kind: 'waiting' }
  /** `nearest` is null when no place is in range, or when the person keeps names off the lock screen, where this notice shows. */
  | { kind: 'watching'; places: number; units: Units; nearest?: Nearest | null }
  | { kind: 'locationOff' }
  | { kind: 'batterySaver' }

/** The text of the ongoing notice (alerts.md 6.3): its one line, and after a line break what it adds when it is opened. */
export function statusText(s: StatusSituation): string {
  switch (s.kind) {
    case 'waiting':
      return 'Finding your position…'
    case 'locationOff':
      return 'Location is off. Tap to turn it on'
    case 'batterySaver':
      return 'Battery Saver is limiting location while the screen is off'
    case 'watching': {
      const within = s.units === 'mi' ? '1 mile' : '2 km'
      if (s.places === 0) return `No places to watch within ${within}`
      if (s.nearest) {
        const rest = s.places === 1 ? `The only place within ${within}` : `The nearest of ${s.places} places within ${within}`
        return `${cut(s.nearest.name, TITLE_MAX)}, ${farPhrase(s.nearest.distanceM, s.nearest.bearingDeg, s.units)}\n${rest}`
      }
      return `Watching ${s.places} ${s.places === 1 ? 'place' : 'places'} within ${within}`
    }
  }
}
