// The form of Add a place (ux.md S-26, new-places.md section 2 step 5) as plain data: what the person has entered, whether
// anything is (Back then asks), the checks Send makes before anything is saved, the days a place may have been seen on, and
// the rows of the nearby list and of the layers. No Vue here: AddPlaceLayer keeps the state and AddPlaceForm draws it.
import { fmtDistance, type Units } from '@rocks/core/format'
import type { LayerRow } from '@rocks/core/ports'
import {
  OPEN_LAYERS,
  PROPOSAL_DAY_MAX_AGE_DAYS,
  PROPOSAL_NEARBY_RADIUS_M,
  PROPOSAL_NOTE_MAX,
  proposalNameProblem,
  proposalNoteProblem,
  type NearbyPlace,
} from '@rocks/core/proposals'
import { reasonWords } from '@rocks/core/reports'
import { hasText, t, type TextKey } from '@rocks/core/text'
import { ownLook, type OwnLook } from './look'

export interface ProposeState {
  /** The layer key; null: "I am not sure"; undefined: not chosen yet. */
  layer: string | null | undefined
  name: string
  note: string
  /** YYYY-MM-DD, the person's local day. */
  day: string
  /** "Mark it visited when it is on the map" (on by default). */
  alsoVisited: boolean
}

export function newProposeState(today: string): ProposeState {
  return { layer: undefined, name: '', note: '', day: today, alsoVisited: true }
}

/** Anything typed or chosen: closing then asks propose.discard_* (there are no drafts). */
export function proposeEntered(s: ProposeState): boolean {
  return s.layer !== undefined || s.name.trim() !== '' || s.note.trim() !== ''
}

/** Counted as typed, in code points, as the server counts. */
const codePoints = (s: string): number => [...s].length

/** How many characters of the note are left (negative: too many). */
export function noteLeft(note: string): number {
  return PROPOSAL_NOTE_MAX - codePoints(note.trim())
}

export interface ProposeProblems {
  layer: string | null
  name: string | null
  note: string | null
}

/** What stops Send, field by field, in the words the form shows; all null when it may be saved. */
export function proposeProblems(s: ProposeState): ProposeProblems {
  const note = proposalNoteProblem(s.note)
  let noteWords: string | null = null
  if (note === 'bad_length') noteWords = noteLeft(s.note) < 0 ? t('log.note.over', { n: -noteLeft(s.note) }) : t('propose.note_short')
  else if (note !== null) noteWords = t('propose.err.invalid', { reason: reasonWords(note) })
  return {
    layer: s.layer === undefined ? t('propose.layer_need') : null,
    name: proposalNameProblem(s.name) === null ? null : t('propose.name_bad'),
    note: noteWords,
  }
}

export const hasProblem = (p: ProposeProblems): boolean => p.layer !== null || p.name !== null || p.note !== null

const DAY_MS = 86_400_000
const dayMs = (d: string): number => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** The days the date picker offers: today and up to 400 days back. */
export function seenBounds(today: string): { min: string; max: string } {
  return { min: dayOf(dayMs(today) - PROPOSAL_DAY_MAX_AGE_DAYS * DAY_MS), max: today }
}

/**
 * One open layer as a row of "Which layer": its glyph, its name and a line saying what belongs in it (`propose.what.<key>`),
 * written for someone adding a place. Not the data's description of the layer, which says where the map's existing places
 * came from ("found from geotagged photos on Wikimedia Commons", "Highlights have a photo"): the owner, 10 December 2026,
 * "If you are adding, you don't need source info for the existing ones." A layer with no line of its own shows its name alone.
 */
export interface LayerChoice {
  key: string
  name: string
  description: string
  look: OwnLook
}

const whatBelongs = (key: string): string => (hasText(`propose.what.${key}`) ? t(`propose.what.${key}` as TextKey) : '')

/** The open layers (new-places.md 3.3) the data has, in the data's order (which keeps families together). */
export function layerChoices(layers: readonly LayerRow[]): LayerChoice[] {
  const open = new Set(OPEN_LAYERS)
  return layers
    .filter((l) => open.has(l.key))
    .map((l) => ({ key: l.key, name: l.name, description: whatBelongs(l.key), look: ownLook(l.key, layers) }))
}

/** One row of "Already on the map nearby". */
export interface NearbyRow {
  id: string
  /** propose.near_row: name, layer and distance. */
  text: string
  look: OwnLook
  /** One of the person's own: the square mini pin and `near_mine`. */
  own: boolean
}

export function nearbyRows(list: readonly NearbyPlace[], layers: readonly LayerRow[], units: Units): NearbyRow[] {
  return list.map((p) => {
    const layerName = p.layer === null ? t('place_mine.layer_none') : (layers.find((l) => l.key === p.layer)?.name ?? '')
    return {
      id: p.id,
      text: t('propose.near_row', { name: p.name, layer: layerName, distance: fmtDistance(p.distM, units) }),
      look: ownLook(p.layer, layers),
      own: p.clientId !== undefined,
    }
  })
}

/** propose.near_none with the radius in the person's units. */
export function nearbyNone(units: Units): string {
  return t('propose.near_none', { distance: fmtDistance(PROPOSAL_NEARBY_RADIUS_M, units) })
}
