import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { ShownStatus } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import type { ReportItem } from '~/lib/reports/service'
import MyReportsView from './MyReportsView.vue'

function item(status: ShownStatus, n: number, over: Partial<ReportItem> = {}): ReportItem {
  return {
    id: `r${n}`, kind: status === 'draft' ? 'draft' : 'report', placeId: `p${n}`, name: `Place ${n}`, layer: 'sheepfolds', at: n,
    day: '2026-12-08', status, summary: 'Found it', reason: null, report: {}, news: null, state: 'queued', ...over,
  }
}

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
type Props = InstanceType<typeof MyReportsView>['$props']
function show(over: Partial<Props> = {}) {
  const w = mount(MyReportsView, { props: { items: [], configured: true, signedIn: true, online: true, ...over } })
  wrappers.push(w)
  return w
}

describe('MyReportsView', () => {
  it('CT-MYREP-01 shows both groups, each row with its status word and explanation [REQ-08]', () => {
    const w = show({ items: [item('waiting', 1), item('accepted', 2), item('failed', 3, { reason: 'the visit was too long ago' })] })
    const waiting = w.get('[data-testid="reports-waiting"]')
    expect(waiting.text()).toContain(t('reports.waiting_head'))
    expect(waiting.findAll('li').map((x) => x.attributes('data-status'))).toEqual(['failed', 'waiting'])
    expect(w.get('[data-testid="report-r3"] [data-testid="report-explain"]').text()).toBe(t('report.explain.failed', { reason: 'the visit was too long ago' }))
    expect(w.get('[data-testid="report-r3"]').findAll('button').map((b) => b.attributes('data-testid'))).toEqual(['report-delete', 'report-open-place'])
    const sent = w.get('[data-testid="reports-sent"]')
    expect(sent.get('[data-testid="report-status"]').text()).toBe(t('report.status.accepted'))
    expect(sent.get('[data-testid="report-explain"]').text()).toBe(t('report.explain.accepted'))
  })

  it('CT-MYREP-02 the sign-in banner shows only when signed out with a server; Sign in asks for it [REQ-08][REQ-07]', async () => {
    expect(show().find('[data-testid="reports-signin-banner"]').exists()).toBe(false)
    expect(show({ configured: false, signedIn: false }).find('[data-testid="reports-signin-banner"]').exists()).toBe(false)
    const w = show({ signedIn: false, items: [item('waiting_signin', 1)] })
    expect(w.get('[data-testid="reports-signin-banner"]').text()).toContain(t('reports.signin_banner'))
    await w.get('[data-testid="reports-signin"]').trigger('click')
    expect(w.emitted('signin')).toHaveLength(1)
    expect(w.get('[data-testid="report-explain"]').text()).toBe(t('report.explain.waiting_signin'))
  })

  it('CT-MYREP-03 Send now shows only when online; offline says so [REQ-08][REQ-05]', async () => {
    const on = show({ items: [item('waiting', 1)] })
    await on.get('[data-testid="report-send_now"]').trigger('click')
    expect(on.emitted('action')?.[0]?.[0]).toBe('send_now')
    const off = show({ online: false, items: [item('waiting', 1)] })
    expect(off.find('[data-testid="report-send_now"]').exists()).toBe(false)
    expect(off.get('[data-testid="reports-offline"]').text()).toBe(t('reports.offline'))
  })

  it('CT-MYREP-04 the empty line with nothing written; Check for news with its last date [REQ-08]', async () => {
    const w = show({ newsAt: Date.UTC(2026, 11, 3, 12) })
    expect(w.get('[data-testid="reports-empty"]').text()).toBe(t('reports.empty'))
    expect(w.get('[data-testid="reports-last-checked"]').text()).toBe(t('reports.last_checked', { date: '3 Dec 2026' }))
    await w.get('[data-testid="reports-refresh"]').trigger('click')
    expect(w.emitted('refresh')).toHaveLength(1)
    const busy = show({ checking: true })
    expect(busy.get('[data-testid="reports-refresh"]').text()).toBe(t('reports.refreshing'))
  })

  it('CT-MYREP-05 Sent shows 50 at a time, then Show more [REQ-08]', async () => {
    const items = Array.from({ length: 60 }, (_, i) => item('sent', i + 1))
    const w = show({ items })
    expect(w.get('[data-testid="reports-sent"]').findAll('li')).toHaveLength(50)
    await w.get('[data-testid="reports-more"]').trigger('click')
    expect(w.emitted('more')).toHaveLength(1)
    await w.setProps({ sentShown: 100 })
    expect(w.get('[data-testid="reports-sent"]').findAll('li')).toHaveLength(60)
    expect(w.find('[data-testid="reports-more"]').exists()).toBe(false)
  })

  it('CT-MYREP-06 a sent report shows each part\'s review and only Withdraw; a sending one has no buttons [REQ-08]', () => {
    const w = show({
      items: [
        item('partly', 1, { news: { status: 'active', parts: [{ part: 'note', review: 'accepted' }, { part: 'position', review: 'rejected' }] } }),
        item('sending', 2),
      ],
    })
    expect(w.get('[data-testid="report-r1"] [data-testid="report-part-note"]').text()).toBe(t('report.part.accepted'))
    expect(w.get('[data-testid="report-r1"] [data-testid="report-part-position"]').text()).toBe(t('report.part.rejected'))
    expect(w.get('[data-testid="report-r1"]').findAll('button').map((b) => b.attributes('data-testid'))).toEqual(['report-withdraw', 'report-open-place'])
    expect(w.get('[data-testid="report-r2"]').findAll('button').map((b) => b.attributes('data-testid'))).toEqual(['report-open-place'])
  })
})
