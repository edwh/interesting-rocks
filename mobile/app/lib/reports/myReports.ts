// The rules of My reports (ux.md S-13) that are not drawing: which group a report is in, its status word and explanation, the
// buttons it offers, how a row is read aloud, and the owner's answer for each reviewed part. Framework-free.
import { fmtDate } from '@rocks/core/format'
import { isReviewable, type ShownStatus } from '@rocks/core/reports'
import { t, type TextKey } from '@rocks/core/text'
import type { ReportItem } from './service'

/** The Sent group shows this many, then "Show more". */
export const SENT_PAGE = 50

const WAITING: ReadonlySet<ShownStatus> = new Set(['draft', 'waiting', 'waiting_signin', 'waiting_server', 'update_needed', 'sending', 'failed'])

/** "Waiting to send" and "Sent", each newest first. */
export function groupItems(items: readonly ReportItem[]): { waiting: ReportItem[]; sent: ReportItem[] } {
  const sorted = [...items].sort((a, b) => b.at - a.at)
  return { waiting: sorted.filter((i) => WAITING.has(i.status)), sent: sorted.filter((i) => !WAITING.has(i.status)) }
}

/** The status word. A report waiting for a newer app is still waiting to send; its explanation says why. */
export function statusWord(s: ShownStatus): string {
  return t(`report.status.${s === 'update_needed' ? 'waiting' : s}` as TextKey)
}

/** The line under a row that says what the status means; empty while sending. */
export function explainText(i: ReportItem): string {
  if (i.status === 'sending') return ''
  if (i.status === 'failed') return t('report.explain.failed', { reason: i.reason ?? t('report.reason.other') })
  if (i.status === 'accepted') {
    const map = (i.news?.parts ?? []).map((p) => p.map)
    if (map.includes('due')) return t('report.explain.accepted_due')
    if (map.includes('live')) return t('report.explain.accepted_live')
  }
  return t(`report.explain.${i.status}` as TextKey)
}

export type ReportAction = 'continue' | 'send_now' | 'signin' | 'withdraw' | 'delete'

/**
 * The buttons of a report: a draft is carried on with or deleted; a queued report can be sent now while online (or after
 * signing in) and withdrawn; one refused for good, or withdrawn, can only be deleted; a sent one can only be withdrawn; a
 * sending one has none.
 */
export function actionsFor(i: ReportItem, o: { online: boolean }): ReportAction[] {
  switch (i.status) {
    case 'draft':
      return ['continue', 'delete']
    case 'waiting':
      return o.online ? ['send_now', 'withdraw'] : ['withdraw']
    case 'waiting_signin':
      return ['signin', 'withdraw']
    case 'waiting_server':
    case 'update_needed':
      return ['withdraw']
    case 'sending':
      return []
    case 'failed':
    case 'withdrawn':
      return ['delete']
    default:
      return ['withdraw']
  }
}

/** The row as a screen reader reads it. */
export function rowSr(i: ReportItem): string {
  return t('reports.row_sr', { place: i.name, summary: i.summary, status: statusWord(i.status), date: i.day ? fmtDate(i.day, 'short') : '' })
}

export interface PartRow {
  part: string
  label: string
  review: string
}

function partLabel(part: string, i: ReportItem): string {
  if (part === 'note') return t('report.sum.note')
  if (part === 'position') return t('report.sum.position_new')
  if (part === 'gone') return t('report.sum.gone')
  if (part === 'access') return t('log.access.head')
  const n = Number(part.slice('detail:'.length))
  const field = i.report.details?.[n]?.field
  if (field === 'position') return t('report.sum.position_wrong')
  return field === undefined ? t('report.sum.details') : t(`log.details.${field}` as TextKey)
}

/** What the owner did with each reviewed part, in the server's order; nothing before the news has come. */
export function partRows(i: ReportItem): PartRow[] {
  const parts = i.news?.parts ?? []
  return parts.filter((p) => isReviewable(p.part)).map((p) => ({ part: p.part, label: partLabel(p.part, i), review: t(`report.part.${p.review}` as TextKey) }))
}
