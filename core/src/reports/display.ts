// What My reports says about a report: the one status word, the review verdict on a sent report, the one-line summary of
// what it says, and the plain words for a refusal (ux.md S-13, S-24). Pure.

import type { PartReview, Report, ReportPartStatus } from '../api/types'
import { hasText, t, type TextKey } from '../text/text'
import { reportStatus, type ReportStatus } from './outbox'

export type ShownStatus =
  | 'draft'
  | 'waiting'
  | 'waiting_signin'
  | 'waiting_server'
  | 'update_needed'
  | 'sending'
  | 'sent'
  | 'checking'
  | 'accepted'
  | 'partly'
  | 'rejected'
  | 'withdrawn'
  | 'failed'

export type Verdict = 'sent' | 'checking' | 'accepted' | 'partly' | 'rejected'

/** The parts the owner reviews. `outcome`, `condition`, `needs` and `presence` are never reviewed (api.md 8.0.1). */
export function isReviewable(part: string): boolean {
  return part === 'position' || part === 'gone' || part === 'access' || part === 'note' || /^detail:\d+$/.test(part)
}

/**
 * What the owner did with the parts of a sent report: no reviewable parts, or only stale ones, is sent; any pending is
 * waiting to be checked; all accepted is accepted; some accepted and the rest rejected or stale is partly accepted; none
 * accepted and at least one rejected is not accepted.
 */
export function reviewVerdict(parts: readonly ReportPartStatus[]): Verdict {
  const reviews: PartReview[] = parts.filter((p) => isReviewable(p.part)).map((p) => p.review)
  const has = (r: PartReview): number => reviews.filter((x) => x === r).length
  if (reviews.length === 0 || has('stale') === reviews.length) return 'sent'
  if (has('pending') > 0) return 'checking'
  const accepted = has('accepted')
  if (accepted === reviews.length) return 'accepted'
  if (accepted > 0) return 'partly'
  return has('rejected') > 0 ? 'rejected' : 'sent'
}

export interface ServerNews {
  status: 'active' | 'withdrawn'
  parts: readonly ReportPartStatus[]
  /** It was fetched by a version of the app that knows of `map` on a part. */
  maps?: true
}

const FROM_OUTBOX: Partial<Record<ReportStatus, ShownStatus>> = {
  draft: 'draft',
  queued: 'waiting',
  needs_sign_in: 'waiting_signin',
  no_server: 'waiting_server',
  update_needed: 'update_needed',
  sending: 'sending',
  failed: 'failed',
  withdrawing: 'withdrawn',
  withdrawn: 'withdrawn',
}

/** The one status a row shows: the local state, then what the server said about a sent report (`news`, when it has). */
export function shownStatus(
  row: { state: string; lastError: string | null },
  ctx: { signedIn: boolean; configured: boolean },
  news?: ServerNews | null,
): ShownStatus {
  const local = reportStatus(row, ctx)
  if (local === 'sent') {
    if (!news) return 'sent'
    return news.status === 'withdrawn' ? 'withdrawn' : reviewVerdict(news.parts)
  }
  return FROM_OUTBOX[local] ?? 'waiting'
}

const CONDITION_KEYS = new Set(['good', 'fair', 'poor', 'very_poor', 'cant_tell'])
const ACCESS_KEYS = new Set(['open', 'limited', 'restricted'])

/**
 * What a report says, as short phrases: the outcome, then condition, needs, gone, position, details, access, note, and last
 * whether it carried the phone's position (decision I-31).
 * A report that cannot be read gives nothing.
 */
export function summaryParts(r: Partial<Report>): string[] {
  const out: string[] = []
  if (r.outcome !== 'found' && r.outcome !== 'not_found' && r.outcome !== 'not_looked') return out
  out.push(t(`report.sum.${r.outcome}` as TextKey))
  if (r.condition !== undefined && CONDITION_KEYS.has(r.condition)) out.push(t('report.sum.cond', { label: t(`log.cond.${r.condition}` as TextKey) }))
  if (r.needs !== undefined && r.needs.length > 0) out.push(t('report.sum.needs'))
  if (r.gone === true) out.push(t('report.sum.gone'))
  const details = r.details ?? []
  const pinWrong = details.some((d) => d.field === 'position')
  if (r.position !== undefined) out.push(t('report.sum.position_new'))
  else if (pinWrong) out.push(t('report.sum.position_wrong'))
  if (details.some((d) => d.field !== 'position')) out.push(t('report.sum.details'))
  if (r.access !== undefined && ACCESS_KEYS.has(r.access)) out.push(t('report.sum.access', { label: t(`report.sum.acc_${r.access}` as TextKey) }))
  if (r.note !== undefined && r.note !== '') out.push(t('report.sum.note'))
  if (r.fix !== undefined && r.fix !== null) out.push(t('report.sum.fix'))
  return out
}

/** The one-line summary, phrases joined by a middle dot. */
export function reportSummary(r: Partial<Report>): string {
  return summaryParts(r).join(' · ')
}

/** Plain words for a `reason` code (REPORT_REASONS); anything else gets the general words. */
export function reasonWords(reason: string | undefined): string {
  const key = `report.reason.${reason ?? ''}`
  return t((hasText(key) ? key : 'report.reason.other') as TextKey)
}
