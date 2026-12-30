import { describe, expect, it } from 'vitest'
import type { ShownStatus } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import { actionsFor, explainText, groupItems, partRows, rowSr, statusWord, SENT_PAGE } from './myReports'
import type { ReportItem } from './service'

function item(status: ShownStatus, over: Partial<ReportItem> = {}): ReportItem {
  return {
    id: `r-${status}`, kind: status === 'draft' ? 'draft' : 'report', placeId: 'wd-q123', name: 'Sheepfold at Rydal', layer: 'sheepfolds',
    at: 1, day: '2026-12-08', status, summary: 'Found it · Note', reason: null, report: {}, news: null, state: 'queued', ...over,
  }
}

describe('My reports', () => {
  it('AU-MYREP-01 drafts, queued, sending and failed wait; the sent, checked and withdrawn go under Sent, each newest first [REQ-08]', () => {
    const all: ShownStatus[] = ['draft', 'waiting', 'waiting_signin', 'waiting_server', 'update_needed', 'sending', 'failed', 'sent', 'checking', 'accepted', 'partly', 'rejected', 'withdrawn']
    const items = all.map((s, i) => item(s, { at: i }))
    const g = groupItems(items)
    expect(g.waiting.map((x) => x.status)).toEqual(['failed', 'sending', 'update_needed', 'waiting_server', 'waiting_signin', 'waiting', 'draft'])
    expect(g.sent.map((x) => x.status)).toEqual(['withdrawn', 'rejected', 'partly', 'accepted', 'checking', 'sent'])
    expect(SENT_PAGE).toBe(50)
  })

  it('AU-MYREP-12 an accepted report says whether its correction is due on the map or on it; with nothing for the map it only says accepted [REQ-08][REQ-10]', () => {
    const news = (...map: ('due' | 'live' | undefined)[]) => ({ status: 'active' as const, parts: map.map((m) => ({ part: 'note', review: 'accepted' as const, ...(m ? { map: m } : {}) })) })
    expect(explainText(item('accepted', { news: news('live', undefined) }))).toBe('What you told us is on the map. Thank you.')
    expect(explainText(item('accepted', { news: news('live', 'due') }))).toBe('Accepted. It goes on the map with the next daily update.')
    expect(explainText(item('accepted', { news: news(undefined) }))).toBe('Checked and accepted. Thank you.')
  })

  it('AU-MYREP-02 every status has its word and its explanation; a refusal names its reason [REQ-08]', () => {
    expect(statusWord('waiting_signin')).toBe(t('report.status.waiting_signin'))
    expect(statusWord('update_needed')).toBe(t('report.status.waiting'))
    expect(explainText(item('update_needed'))).toBe(t('report.explain.update_needed'))
    expect(explainText(item('failed', { reason: 'the visit was too long ago' }))).toBe(t('report.explain.failed', { reason: 'the visit was too long ago' }))
    expect(explainText(item('sending'))).toBe('')
    for (const s of ['draft', 'waiting', 'sent', 'checking', 'accepted', 'partly', 'rejected', 'withdrawn'] as const) {
      expect(explainText(item(s))).toBe(t(`report.explain.${s}`))
    }
  })

  it('AU-MYREP-03 the buttons: Send now only for a queued report while online, Delete only for what was never sent, Withdraw for the rest, none while sending [REQ-08]', () => {
    expect(actionsFor(item('waiting'), { online: true })).toEqual(['send_now', 'withdraw'])
    expect(actionsFor(item('waiting'), { online: false })).toEqual(['withdraw'])
    expect(actionsFor(item('waiting_signin'), { online: true })).toEqual(['signin', 'withdraw'])
    expect(actionsFor(item('sending'), { online: true })).toEqual([])
    expect(actionsFor(item('failed'), { online: true })).toEqual(['delete'])
    expect(actionsFor(item('draft'), { online: true })).toEqual(['continue', 'delete'])
    for (const s of ['sent', 'checking', 'accepted', 'partly', 'rejected'] as const) expect(actionsFor(item(s), { online: true })).toEqual(['withdraw'])
    expect(actionsFor(item('withdrawn'), { online: true })).toEqual(['delete'])
  })

  it('AU-MYREP-04 the row is read aloud as place, summary, status and date [REQ-08]', () => {
    expect(rowSr(item('sent'))).toBe(t('reports.row_sr', { place: 'Sheepfold at Rydal', summary: 'Found it · Note', status: t('report.status.sent'), date: '8 Dec 2026' }))
  })

  it('AU-MYREP-05 each reviewed part shows the owner\'s answer in words [REQ-08]', () => {
    const parts = [
      { part: 'note', review: 'accepted' },
      { part: 'position', review: 'rejected' },
      { part: 'detail:0', review: 'pending' },
      { part: 'detail:1', review: 'accepted' },
      { part: 'access', review: 'stale' },
      { part: 'outcome', review: 'accepted' },
    ] as const
    const report = { details: [{ field: 'name' as const, text: 'Rydal Fold' }, { field: 'position' as const, text: '' }] }
    const rows = partRows(item('partly', { report, news: { status: 'active', parts: [...parts] } }))
    expect(rows).toEqual([
      { part: 'note', label: t('report.sum.note'), review: t('report.part.accepted') },
      { part: 'position', label: t('report.sum.position_new'), review: t('report.part.rejected') },
      { part: 'detail:0', label: t('log.details.name'), review: t('report.part.pending') },
      { part: 'detail:1', label: t('report.sum.position_wrong'), review: t('report.part.accepted') },
      { part: 'access', label: t('log.access.head'), review: t('report.part.stale') },
    ])
    expect(partRows(item('sent'))).toEqual([])
  })
})
