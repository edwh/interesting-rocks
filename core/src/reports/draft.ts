// The Log a visit sheet's draft and the rules that turn it into a report (api.md 8.0). The sheet holds a ReportDraft; the
// matrix of which parts go with which outcome decides what survives a change of outcome; buildReport makes the wire report
// (nothing blank, nothing the outcome disallows) and runs the same validation the server runs, so a saved report is one the
// server will accept.

import type { ClientPlatform, Condition, Need, Outcome, Presence, Report, ReportAccess, ReportDetail, ReportFix, ReportPlace } from '../api/types'
import { distanceMetres } from '../geo/distance'
import { usableFix, type PresenceContext, type PresenceFix } from './presence'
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

/** The sheet's draft of a report already written, so that the person can change what they said ("Edit my visit"). */
export function draftOf(r: Partial<Report>): ReportDraft {
  const d: ReportDraft = { outcome: r.outcome ?? null, needs: [...(r.needs ?? [])], gone: r.gone === true, details: (r.details ?? []).map((x) => ({ ...x })), note: r.note ?? '' }
  if (r.condition !== undefined) d.condition = r.condition
  if (r.access !== undefined) d.access = r.access
  if (r.position !== undefined) d.position = { ...r.position }
  return d
}

/** True when two drafts would make the same report: nothing has changed that is worth sending again. */
export function sameDraft(a: ReportDraft, b: ReportDraft): boolean {
  const said = (d: ReportDraft): string =>
    JSON.stringify([
      d.outcome, d.condition ?? null, [...d.needs].sort(), d.access ?? null, d.gone,
      d.position === undefined ? null : [d.position.lat, d.position.lon, d.position.method, d.position.accuracyM ?? null],
      d.details.map((x) => [x.field, cleanText(x.text)]).sort(), cleanText(d.note),
    ])
  return said(a) === said(b)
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
  /** Where the phone was, as reportFix gives it; null or absent with no usable fix (api.md 8.0.4). */
  fix?: ReportFix | null
  /** The person's switch on the sheet: false leaves the fix out. Absent means on (decision I-31). */
  sendFix?: boolean
  client: { app: string; platform: ClientPlatform }
}

/**
 * The `fix` part for a report written now (api.md 8.0.4, decision I-31): the fix the presence rule would use (usableFix: fresh,
 * dated today, permission granted, not a mock, 100 m or better), with lat and lon at 5 decimals and the accuracy rounded up to a
 * whole metre; null when there is none. Whether the report may carry it is fixWillSend's question.
 */
export function reportFix(fix: PresenceFix | null, ctx: PresenceContext): ReportFix | null {
  const use = usableFix(fix, ctx)
  if (use === null || use.accuracyM < 0) return null
  return { lat: round5(use.lat), lon: round5(use.lon), accuracyM: Math.ceil(use.accuracyM) }
}

/** Whether a report of this outcome carries the fix: found or not found, a fix to send, and the switch not turned off. */
export function fixWillSend(outcome: Outcome | null, fix: ReportFix | null | undefined, sendFix: boolean | undefined): boolean {
  return outcome !== null && allowedParts(outcome).includes('fix') && fix !== null && fix !== undefined && sendFix !== false
}

/** The most characters (code points) of a place's name and source a report carries (api.md 8.0). */
export const PLACE_TEXT_MAX = 200

/** The first `max` code points of cleaned text, with any space the cut leaves at the end trimmed. */
function cutText(s: string, max: number): string {
  const clean = cleanText(s)
  if (codePointLength(clean) <= max) return clean
  return cleanText(Array.from(clean).slice(0, max).join(''))
}

/**
 * The place as a report carries it: the snapshot the phone showed, with the name and source cut to their first 200
 * characters. About 74 places in the data have longer names (listed buildings, up to 358); the server takes 200 and the
 * report is about the place's id, so the cut loses nothing the review needs (review 2, SL-01; the server cuts a synced
 * name the same way).
 */
export function reportPlace(p: ReportPlace): ReportPlace {
  const out: ReportPlace = { ...p, name: cutText(p.name, PLACE_TEXT_MAX) }
  if (typeof p.src === 'string') out.src = cutText(p.src, PLACE_TEXT_MAX)
  return out
}

/** The wire report for a draft, validated as the server will. Blank notes, empty needs and empty details are left out. */
export function buildReport(d: ReportDraft, c: ReportContext, nowMs: number): ReportValidation {
  const raw: Record<string, unknown> = { v: 1, id: c.id, place: reportPlace(c.place), day: c.day }
  if (d.outcome !== null) raw.outcome = d.outcome
  if (c.presence) raw.presence = c.presence
  if (fixWillSend(d.outcome, c.fix, c.sendFix)) raw.fix = c.fix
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
  const raw: Record<string, unknown> = { v: 1, id: c.id, place: reportPlace(c.place), day: c.day, outcome: 'found', origin: 'notification' }
  if (c.presence) raw.presence = c.presence
  raw.client = c.client
  return validateReport(raw, { nowMs })
}

export type { Report }
