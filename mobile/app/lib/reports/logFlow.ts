// The steps of the Log a visit layer that sit between a tap and the store (ux.md S-12): the three choices of the position row,
// a proposed new position checked and, when far, asked about, the words for a report that cannot be sent as written, and what
// the layer does after Send or Save. Framework-free; the layer gives it the dialog and the units.
import { fmtDistance, type Units } from '@rocks/core/format'
import { reasonWords, type DraftIssue, type ReportDraft } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import { addDetail, proposalCheck, removeDetail, type Line } from './logModel'
import type { SubmitOutcome } from './service'

/** "No comment", "The pin is in the wrong place", "The pin is wrong and I can show where it is". */
export type PositionMode = 'ok' | 'wrong' | 'fixed'

/** The mode the row shows. `wantFix` is the layer's own note that "I can show where it is" was chosen before a position was. */
export function positionMode(d: ReportDraft, wantFix: boolean): PositionMode {
  if (d.position !== undefined || wantFix) return 'fixed'
  return d.details.some((x) => x.field === 'position') ? 'wrong' : 'ok'
}

/** The draft for a mode: "wrong" is the detail `position`, "fixed" is a new position (set later), "ok" neither. */
export function setPositionMode(d: ReportDraft, mode: PositionMode): ReportDraft {
  const base: ReportDraft = removeDetail({ ...d }, 'position')
  if (mode !== 'fixed') delete base.position
  return mode === 'wrong' ? addDetail(base, 'position') : base
}

export interface Proposed {
  lat: number
  lon: number
  method: 'gps' | 'map'
  /** The fix's accuracy, for "Use my position". */
  accuracyM?: number
}

export type ProposalResult = { kind: 'set'; draft: ReportDraft } | { kind: 'refused'; message: string } | { kind: 'cancelled' }

/** The best accuracy a position from GPS may have (api.md: accuracyM 1 to 50). */
export const GPS_POSITION_MAX_ACCURACY_M = 50

/**
 * Checks a proposed position against where the map has the place and puts it in the draft: GPS must be 50 m or better, under
 * 5 m and over 50 km are refused, over 5 km is asked about first (`confirmFar` is the dialog, given the distance in words).
 * A proposed position is the only place coordinates are sent (REQ-14), and only when the person chose to send one.
 */
export async function proposePosition(
  d: ReportDraft,
  placePos: readonly [number, number],
  p: Proposed,
  o: { units: Units; confirmFar: (distance: string) => Promise<boolean> },
): Promise<ProposalResult> {
  let accuracyM: number | undefined
  if (p.method === 'gps') {
    const acc = p.accuracyM ?? Infinity
    if (!(acc <= GPS_POSITION_MAX_ACCURACY_M)) return { kind: 'refused', message: t('log.position.rough', { n: Number.isFinite(acc) ? Math.ceil(acc) : '?' }) }
    accuracyM = Math.max(1, Math.ceil(acc))
  }
  const check = proposalCheck(placePos, [p.lat, p.lon])
  if (check.verdict === 'too_small') return { kind: 'refused', message: t('log.position.too_small') }
  if (check.verdict === 'too_far') return { kind: 'refused', message: t('log.position.too_far') }
  if (check.verdict === 'confirm' && !(await o.confirmFar(fmtDistance(check.distanceM, o.units)))) return { kind: 'cancelled' }
  const next = setPositionMode(d, 'fixed')
  next.position = accuracyM === undefined ? { lat: p.lat, lon: p.lon, method: p.method } : { lat: p.lat, lon: p.lon, method: p.method, accuracyM }
  return { kind: 'set', draft: next }
}

/** The line under a chosen position: how far it is, as a warning above 500 m. */
export function farLine(placePos: readonly [number, number], d: ReportDraft, units: Units): Line | null {
  if (d.position === undefined) return null
  const check = proposalCheck(placePos, [d.position.lat, d.position.lon])
  const distance = fmtDistance(check.distanceM, units)
  const warn = check.verdict === 'warn' || check.verdict === 'confirm'
  return { key: warn ? 'log.position.far_warn' : 'log.position.set_far', params: { distance } }
}

const ISSUE_REASON: Partial<Record<DraftIssue, string>> = {
  gps_position_needs_accuracy: 'accuracy_required',
  position_outside_area: 'out_of_range',
  note_too_long: 'bad_length',
  note_too_many_lines: 'too_many_lines',
  detail_too_long: 'bad_length',
}

/** Plain words for what stops a report being saved; `reason` is the validator's reason for a rejected one. */
export function issueText(issue: DraftIssue | 'rejected', reason?: string): string {
  switch (issue) {
    case 'no_outcome':
      return t('log.outcome.required')
    case 'not_looked_needs_text':
      return t('log.outcome.not_looked_needs')
    case 'position_not_moved':
      return t('log.position.too_small')
    case 'position_too_far':
      return t('log.position.too_far')
    case 'too_many_details':
      return t('log.details.max')
    case 'rejected':
      return t('log.err.invalid', { reason: reasonWords(reason) })
    default:
      return t('log.err.invalid', { reason: reasonWords(ISSUE_REASON[issue]) })
  }
}

export interface AfterSubmit {
  /** The layer closes back to the card. */
  close: boolean
  /** The snackbar, if any. */
  toast: string | null
  /** Ask "Report saved. Sign in to send it." */
  signIn: boolean
  /** Words shown above the button; the layer stays open and keeps what was written. */
  error: string | null
  /** Move focus to the outcome group (nothing chosen). */
  focusOutcome: boolean
}

/** What the layer does after the one tap (ux.md S-12 "Result"). */
export function afterSubmit(o: SubmitOutcome): AfterSubmit {
  const stay = (error: string, focusOutcome = false): AfterSubmit => ({ close: false, toast: null, signIn: false, error, focusOutcome })
  // Photos that could not go with the report are kept with the visit (review 4, A1): the person is told, in place of the
  // report's own snackbar, which matters less than photos that did not go.
  const kept = 'photosKept' in o && (o.photosKept ?? 0) > 0
  switch (o.kind) {
    case 'sent':
      return { close: true, toast: t(kept ? 'log.photos_kept' : 'log.sent'), signIn: false, error: null, focusOutcome: false }
    case 'saved':
      if (o.why === 'signedout') return { close: true, toast: kept ? t('log.photos_kept') : null, signIn: true, error: null, focusOutcome: false }
      return { close: true, toast: t(kept ? 'log.photos_kept' : 'log.saved'), signIn: false, error: null, focusOutcome: false }
    case 'refused':
      return stay(kept ? `${o.text} ${t('log.photos_kept')}` : o.text)
    case 'invalid':
      return stay(issueText(o.issue, o.reason), o.issue === 'no_outcome')
    case 'gone_locked':
      return stay(t('log.gone.locked'))
    case 'needs_signin':
      return stay(t('log.signin_needed'))
    default:
      return stay(t('error.unknown'))
  }
}
