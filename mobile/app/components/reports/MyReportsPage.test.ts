import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { Presence } from '@rocks/core/api'
import { t } from '@rocks/core/text'
import { newDraftState } from '~/lib/reports/drafts'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { PLACE } from '~/lib/reports/testkit'
import { useReportsStore } from '~/stores/reports'
import { useUiStore } from '~/stores/ui'
import MyReportsPage from './MyReportsPage.vue'

const AT: Presence = { band: 'at', distanceM: 25, accuracyM: 10 }
const ID = '01a25518-8500-7c3a-9d4e-5a1b2c3d4e51'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

async function writeReport(env: StoreEnv, o: { send: boolean }): Promise<void> {
  const store = useReportsStore()
  await store.start()
  const s = newDraftState({ id: ID, place: PLACE, day: '2026-12-08', nowMs: env.fakes.clock.now() })
  s.draft = { ...s.draft, outcome: 'found', note: 'Moss.' }
  if (!o.send) {
    await store.saveDraft(s, true)
    return
  }
  expect(await store.submit(s, AT)).toEqual({ kind: 'sent' })
}

async function show(env: StoreEnv): Promise<VueWrapper> {
  const w = mount(MyReportsPage, { attachTo: document.body, global: env.global })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find('[data-testid="reports-view"]').exists()).toBe(true))
  return w
}

describe('MyReportsPage', () => {
  it('CT-MYREPP-01 asks the server for news when it opens and shows a sent report under Sent [REQ-08]', async () => {
    const env = await makeStoreEnv()
    await writeReport(env, { send: true })
    const w = await show(env)
    await vi.waitFor(() => expect(env.server.listCalls).toBe(1))
    await vi.waitFor(() => expect(w.find(`[data-testid="report-${ID}"]`).attributes('data-status')).toBe('sent'))
  })

  it('CT-MYREPP-02 withdraw asks first, then posts once and the row says Withdrawn [REQ-08]', async () => {
    const env = await makeStoreEnv()
    await writeReport(env, { send: true })
    const w = await show(env)
    await vi.waitFor(() => expect(w.find(`[data-testid="report-${ID}"] [data-testid="report-withdraw"]`).exists()).toBe(true))
    await w.get(`[data-testid="report-${ID}"] [data-testid="report-withdraw"]`).trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog?.title).toBe(t('report.withdraw_title')))
    expect(ui.dialog?.body).toBe(t('report.withdraw_body'))
    ui.answerDialog('confirm')
    await vi.waitFor(() => expect(w.get(`[data-testid="report-${ID}"]`).attributes('data-status')).toBe('withdrawn'))
    expect(env.server.withdrawCalls).toEqual([ID])
    expect(ui.toasts.map((x) => x.text)).toContain(t('report.withdrawn'))
  })

  it('CT-MYREPP-02b withdrawing a visit log with photos says its photos stay; Cancel withdraws nothing [REQ-08]', async () => {
    const env = await makeStoreEnv({ photos: true })
    await writeReport(env, { send: true })
    await env.user.insertMyPhoto({ clientId: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e99', account: `acct-${env.access.email.value ?? 'a'}`, reportClientId: ID, placeId: PLACE.id, placeSnapshot: '{}', file: null, record: null, sha256: null, state: 'sent', createdAt: env.fakes.clock.now() })
    const w = await show(env)
    await vi.waitFor(() => expect(w.find(`[data-testid="report-${ID}"] [data-testid="report-withdraw"]`).exists()).toBe(true))
    await w.get(`[data-testid="report-${ID}"] [data-testid="report-withdraw"]`).trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog?.title).toBe(t('report.withdraw_title')))
    expect(ui.dialog?.body).toBe(`${t('report.withdraw_body')} ${t('reports.withdraw_photos')}`)
    ui.answerDialog('cancel')
    await new Promise((r) => setTimeout(r, 20))
    expect(env.server.withdrawCalls).toEqual([])
  })

  it('CT-MYREPP-03 delete of a draft asks, removes it, and Undo puts it back [REQ-08]', async () => {
    const env = await makeStoreEnv()
    await writeReport(env, { send: false })
    const w = await show(env)
    await vi.waitFor(() => expect(w.find(`[data-testid="report-${ID}"] [data-testid="report-delete"]`).exists()).toBe(true))
    await w.get(`[data-testid="report-${ID}"] [data-testid="report-delete"]`).trigger('click')
    const ui = useUiStore()
    expect(ui.dialog?.title).toBe(t('report.delete_title'))
    ui.answerDialog('confirm')
    await vi.waitFor(() => expect(w.find('[data-testid="reports-empty"]').exists()).toBe(true))
    const toast = ui.toasts.find((x) => x.text === t('report.deleted'))
    expect(toast?.actionLabel).toBe(t('common.undo'))
    toast?.onAction?.()
    await vi.waitFor(() => expect(w.find(`[data-testid="report-${ID}"]`).exists()).toBe(true))
  })

  it('CT-MYREPP-04 signed out with a report kept from before, Sign in goes through requireSignIn and sends what was waiting [REQ-08][REQ-07]', async () => {
    // Since I-25 a signed-out person cannot write a report: this one was queued while signed in and offline (or by an
    // earlier build), and the person has signed out since.
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    const { useConnectivityStore } = await import('~/stores/connectivity')
    useConnectivityStore().online = false
    const s = newDraftState({ id: ID, place: PLACE, day: '2026-12-08', nowMs: env.fakes.clock.now() })
    s.draft = { ...s.draft, outcome: 'found', note: 'Moss.' }
    expect(await store.submit(s, AT)).toEqual({ kind: 'saved', why: 'offline' })
    useConnectivityStore().online = true
    env.access.signedIn.value = false
    const w = await show(env)
    await vi.waitFor(() => expect(w.find('[data-testid="reports-signin"]').exists()).toBe(true))
    await w.get('[data-testid="reports-signin"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toEqual([ID]))
    expect(env.access.signInRequests).toEqual(['reports'])
    await vi.waitFor(() => expect(w.get(`[data-testid="report-${ID}"]`).attributes('data-status')).toBe('sent'))
  })

  it('CT-MYREPP-05 Open the place and carrying on with a draft are left to the route page [REQ-08]', async () => {
    const env = await makeStoreEnv()
    await writeReport(env, { send: false })
    const w = await show(env)
    await vi.waitFor(() => expect(w.find(`[data-testid="report-${ID}"]`).exists()).toBe(true))
    await w.get('[data-testid="report-continue"]').trigger('click')
    await w.get('[data-testid="report-open-place"]').trigger('click')
    expect(w.emitted('continue')).toEqual([[PLACE.id]])
    expect(w.emitted('open-place')).toEqual([[PLACE.id]])
  })
})
