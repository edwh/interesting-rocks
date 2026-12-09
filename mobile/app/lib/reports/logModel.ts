// The rules of the Log a visit sheet that are not drawing (ux.md S-12): which rows an outcome allows, the wording set of the
// condition scale, the button and the hint under it, the checks on a proposed position, the position line, and the edits
// of the draft. Framework-free, so every rule is tested without a component. The draft itself and the parts it may carry are
// core's (core/src/reports/draft.ts).
import type { DetailField, Need, Outcome, Presence, PresenceBand, ReportFix } from '@rocks/core/api'
import { fmtAbout, type Units } from '@rocks/core/format'
import { distanceMetres } from '@rocks/core/geo'
import { dayNumber, dayString, isDraftEmpty, type ReportDraft } from '@rocks/core/reports'
import type { TextKey } from '@rocks/core/text'

export type RowId = 'when' | 'condition' | 'needs' | 'gone' | 'access' | 'position' | 'details' | 'note' | 'alsoVisited'

/** The rows the sheet draws for an outcome, in order: api.md's part matrix as the screen's rows. */
export function visibleRows(outcome: Outcome | null): RowId[] {
  switch (outcome) {
    case 'found':
      return ['when', 'condition', 'needs', 'access', 'position', 'details', 'note', 'alsoVisited']
    case 'not_found':
      return ['when', 'gone', 'access', 'position', 'details', 'note']
    case 'not_looked':
      return ['when', 'position', 'details', 'note']
    default:
      return ['when']
  }
}

/** The layers whose works are meant to wear away use the "weathering" words for the condition scale (D-UX-30). */
const ART_LAYERS: readonly string[] = ['goldsworthy', 'landart']
export const glossKind = (layerKey: string): 'art' | 'default' => (ART_LAYERS.includes(layerKey) ? 'art' : 'default')

export interface SendContext {
  configured: boolean
  signedIn: boolean
  online: boolean
}

/** The button word, and the line under it explaining why the report will be kept rather than sent (null when it will be sent). */
export function sendHint(c: SendContext): { button: 'log.send' | 'log.save'; hint: 'log.hint_noserver' | 'log.hint_signedout' | 'log.hint_offline' | null } {
  if (!c.configured) return { button: 'log.save', hint: 'log.hint_noserver' }
  if (!c.signedIn) return { button: 'log.save', hint: 'log.hint_signedout' }
  if (!c.online) return { button: 'log.save', hint: 'log.hint_offline' }
  return { button: 'log.send', hint: null }
}

export type ProposalVerdict = 'too_small' | 'too_far' | 'ok' | 'warn' | 'confirm'
const round5 = (x: number): number => Math.round(x * 1e5) / 1e5

/**
 * A proposed new position against where the map has the place: under 5 m is the same spot, over 50 km is refused, over 500 m
 * warns, over 5 km asks first. Both ends are rounded to five decimals as the server does before it measures.
 */
export function proposalCheck(place: readonly [number, number], proposed: readonly [number, number]): { distanceM: number; verdict: ProposalVerdict } {
  const d = distanceMetres([round5(place[0]), round5(place[1])], [round5(proposed[0]), round5(proposed[1])])
  if (d < 5) return { distanceM: d, verdict: 'too_small' }
  if (d > 50_000) return { distanceM: d, verdict: 'too_far' }
  if (d > 5_000) return { distanceM: d, verdict: 'confirm' }
  if (d > 500) return { distanceM: d, verdict: 'warn' }
  return { distanceM: d, verdict: 'ok' }
}

export interface Line {
  key: TextKey
  params: Record<string, string | number>
}

/**
 * The presence distance is rounded up to the next 25 m before it is kept and sent (api.md 8.0.2), so it is a step, not a
 * reading: the first step means anywhere from 0 to 25 m, which at a phone's GPS is the place itself. Said as "right here",
 * never as "about 30 yards" for a phone standing on the place's own position.
 */
const FIRST_STEP_M = 25

/** What the position check says. The report carries the band; the words come from it. */
export function presenceLine(p: Presence, o: { units: Units; dayIsToday: boolean }): Line {
  if (!o.dayIsToday) return { key: 'log.pos.past', params: {} }
  switch (p.band) {
    case 'at':
    case 'near': {
      const d = p.distanceM ?? 0
      return { key: p.band === 'at' ? 'log.pos.at' : 'log.pos.near', params: { about: fmtAbout(d <= FIRST_STEP_M ? 0 : d, o.units), n: p.accuracyM ?? 0 } }
    }
    case 'away':
      return { key: 'log.pos.away', params: {} }
    default:
      return { key: 'log.pos.none', params: {} }
  }
}

/**
 * What the sheet says about the phone's own position (decision I-31, api.md 8.0.4): for found and not found, whether it will be
 * sent (with its accuracy), that there is none to send, or that the person switched it off; for did not look, that it never is.
 * `box` says whether the switch is shown. Null before an outcome is chosen. The same rule as core's fixWillSend.
 */
export function fixLine(outcome: Outcome | null, fix: ReportFix | null, sendFix: boolean): { box: boolean; line: Line } | null {
  if (outcome === null) return null
  if (outcome === 'not_looked') return { box: false, line: { key: 'log.fix.not_looked', params: {} } }
  if (!sendFix) return { box: true, line: { key: 'log.fix.off', params: {} } }
  if (fix === null) return { box: true, line: { key: 'log.fix.none', params: {} } }
  return { box: true, line: { key: 'log.fix.on', params: { n: fix.accuracyM } } }
}

/** "It has gone" needs the person at the place: enabled at `at`, waiting while a position is still being found, else locked. */
export function goneState(band: PresenceBand, finding: boolean): 'enabled' | 'locked' | 'waiting' {
  if (band === 'at') return 'enabled'
  return band === 'unknown' && finding ? 'waiting' : 'locked'
}

// ---- the draft ----------------------------------------------------------------------------------------------------

const NEED_HELP: readonly [Need, TextKey][] = [
  ['repair', 'log.needs.help_repair'],
  ['clean', 'log.needs.help_clean'],
  ['safety', 'log.needs.help_safety'],
  ['path', 'log.needs.help_path'],
]

export function toggleNeed(d: ReportDraft, need: Need, on: boolean): ReportDraft {
  const has = d.needs.includes(need)
  if (on && !has) return { ...d, needs: [...d.needs, need] }
  if (!on && has) return { ...d, needs: d.needs.filter((n) => n !== need) }
  return d
}

/** The help sentences that go with the ticked needs, in the order the sheet lists the needs. */
export function helpFor(needs: readonly Need[]): TextKey[] {
  return NEED_HELP.filter(([n]) => needs.includes(n)).map(([, key]) => key)
}

export const MAX_DETAILS = 5
export const DETAIL_FIELDS: readonly DetailField[] = ['name', 'kind', 'year', 'artist', 'description', 'layer', 'other']

/** Adds a detail with an empty box: once per field, "something else" once (the sheet allows one), five at most. */
export function addDetail(d: ReportDraft, field: DetailField): ReportDraft {
  if (d.details.length >= MAX_DETAILS || d.details.some((x) => x.field === field)) return d
  return { ...d, details: [...d.details, { field, text: '' }] }
}
export function removeDetail(d: ReportDraft, field: DetailField): ReportDraft {
  return { ...d, details: d.details.filter((x) => x.field !== field) }
}
export function setDetailText(d: ReportDraft, field: DetailField, text: string): ReportDraft {
  return { ...d, details: d.details.map((x) => (x.field === field ? { ...x, text } : x)) }
}
/** "The pin is in the wrong place" is the detail `position` with no text; it counts towards the five. */
export function setPositionWrong(d: ReportDraft, on: boolean): ReportDraft {
  return on ? addDetail(d, 'position') : removeDetail(d, 'position')
}

/** A note, a new position or a detail makes the report something that may become public (ux.md S-12 "Warning"). */
export function showPublicWarning(d: ReportDraft): boolean {
  return d.note.trim() !== '' || d.position !== undefined || d.details.length > 0
}

/** Anything entered, the outcome included: closing then asks whether to keep the draft. */
export const isEntered = (d: ReportDraft): boolean => !isDraftEmpty(d)

/** The dates a visit may have: not after today, not more than a year back (api.md allows 400 days). */
export function dateBounds(today: string): { min: string; max: string } {
  const n = dayNumber(today)
  return { min: n === null ? today : dayString(n - 365), max: today }
}
