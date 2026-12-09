// The Log a visit sheet's draft and the rules that turn it into a report (api.md 8.0). The sheet holds a ReportDraft; the
// matrix of which parts go with which outcome decides what survives a change of outcome; buildReport makes the wire report
// (nothing blank, nothing the outcome disallows) and runs the same validation the server runs, so a saved report is one the
// server will accept.

import type { ClientPlatform, Condition, Need, Outcome, Presence, Report, ReportAccess, ReportDetail, ReportPlace } from '../api/types'
import { distanceMetres } from '../geo/distance'
import { cleanText, codePointLength, countLineFeeds, round5 } from './text'
import { BOX, MAX_MOVE_M, MIN_MOVE_M, PART_MATRIX, validateReport, type PartName, type ReportValidation } from './validate'

export interface DraftPosition {
  lat: number
  lon: number
  method: 'gps' | 'map'
  accuracyM?: number
}
export interface ReportDraft {
  outcome: Outcome | null
  condition?: Condition
  needs: Need[]
  access?: ReportAccess
  gone: boolean
  position?: DraftPosition
  details: ReportDetail[]
  note: string
}

export function emptyDraft(): ReportDraft {
  return { outcome: null, needs: [], gone: false, details: [], note: '' }
}

export function allowedParts(outcome: Outcome): readonly PartName[] {
  return PART_MATRIX[outcome]
}

/** Changes the outcome, dropping every part the new outcome does not allow; `dropped` names them so the sheet can say so. */
export function setOutcome(d: ReportDraft, outcome: Outcome): { draft: ReportDraft; dropped: PartName[] } {
  const allowed = allowedParts(outcome)
  const next: ReportDraft = { ...d, outcome }
  const dropped: PartName[] = []
  const drop = (part: PartName, present: boolean, clear: () => void): void => {
    if (present && !allowed.includes(part)) {
      dropped.push(part)
      clear()
    }
  }
  drop('condition', d.condition !== undefined, () => delete next.condition)
  drop('needs', d.needs.length > 0, () => (next.needs = []))
  drop('gone', d.gone, () => (next.gone = false))
  drop('access', d.access !== undefined, () => delete next.access)
  drop('position', d.position !== undefined, () => delete next.position)
  return { draft: next, dropped }
}

export function isDraftEmpty(d: ReportDraft): boolean {
  return (
    d.outcome === null &&
    d.condition === undefined &&
    d.needs.length === 0 &&
    d.access === undefined &&
    !d.gone &&
    d.position === undefined &&
    d.details.length === 0 &&
    cleanText(d.note) === ''
  )
}

export type DraftIssue =
  | 'no_outcome'
  | 'not_looked_needs_text'
  | 'gps_position_needs_accuracy'
  | 'position_outside_area'
  | 'position_not_moved'
  | 'position_too_far'
  | 'note_too_long'
  | 'note_too_many_lines'
  | 'too_many_details'
  | 'detail_too_long'

/** What stops this draft being saved, told before the server has to. An empty list means it can be saved. */
export function draftIssues(d: ReportDraft, placePos: readonly [number, number]): DraftIssue[] {
  const out: DraftIssue[] = []
  if (d.outcome === null) return ['no_outcome']
  const note = cleanText(d.note)
  if (d.outcome === 'not_looked' && note === '' && d.details.length === 0) out.push('not_looked_needs_text')
  if (d.position && allowedParts(d.outcome).includes('position')) {
    const lat = round5(d.position.lat)
    const lon = round5(d.position.lon)
    if (lat < BOX.latMin || lat > BOX.latMax || lon < BOX.lonMin || lon > BOX.lonMax) out.push('position_outside_area')
    else {
      const moved = distanceMetres([round5(placePos[0]), round5(placePos[1])], [lat, lon])
      if (moved < MIN_MOVE_M) out.push('position_not_moved')
      if (moved > MAX_MOVE_M) out.push('position_too_far')
    }
    if (d.position.method === 'gps' && d.position.accuracyM === undefined) out.push('gps_position_needs_accuracy')
  }
  if (codePointLength(note) > 500) out.push('note_too_long')
  if (countLineFeeds(note) > 8) out.push('note_too_many_lines')
  if (d.details.length > 5) out.push('too_many_details')
  if (d.details.some((x) => codePointLength(cleanText(x.text)) > 200)) out.push('detail_too_long')
  return out
}

export interface ReportContext {
  /** Made when the sheet is saved (newReportId) and never changed. */
  id: string
  place: ReportPlace
  /** The person's local date of the visit. */
  day: string
  presence?: Presence
  client: { app: string; platform: ClientPlatform }
}

/** The wire report for a draft, validated as the server will. Blank notes, empty needs and empty details are left out. */
export function buildReport(d: ReportDraft, c: ReportContext, nowMs: number): ReportValidation {
  const raw: Record<string, unknown> = { v: 1, id: c.id, place: c.place, day: c.day }
  if (d.outcome !== null) raw.outcome = d.outcome
  if (c.presence) raw.presence = c.presence
  if (d.condition !== undefined) raw.condition = d.condition
  if (d.needs.length > 0) raw.needs = d.needs
  if (d.access !== undefined) raw.access = d.access
  if (d.gone) raw.gone = true
  if (d.position) raw.position = d.position
  const details = d.details.filter((x) => x.field === 'position' || cleanText(x.text) !== '')
  if (details.length > 0) raw.details = details
  const note = cleanText(d.note)
  if (note !== '') raw.note = note
  raw.client = c.client
  return validateReport(raw, { nowMs })
}

/** A notification's "Mark visited" as a report: found, nothing but presence (api.md; by default no report is made, I-09). */
export function buildNotificationReport(c: ReportContext, nowMs: number): ReportValidation {
  const raw: Record<string, unknown> = { v: 1, id: c.id, place: c.place, day: c.day, outcome: 'found', origin: 'notification' }
  if (c.presence) raw.presence = c.presence
  raw.client = c.client
  return validateReport(raw, { nowMs })
}

export type { Report }
