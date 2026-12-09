import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import type { Report } from '../api/types'
import { FakeClock } from '../ports/fakes'
import { TransportError } from '../ports/http'
import { createServerApi } from '../server/api'
import { ServerClient } from '../server/client'
import { ServerError } from '../server/error'
import { QuietLog } from '../sync/engine.testkit'
import { canonicalise } from './canonical'
import { parseLastError, reportStatus, ReportOutbox } from './outbox'
import { FakeReportsServer, MemoryReportStore } from './outbox.testkit'
import { validateReport } from './validate'

const NOW = 1796731200000

function make() {
  const clock = new FakeClock({ nowMs: NOW })
  const server = new FakeReportsServer(() => clock.now())
  const store = new MemoryReportStore()
  const log = new QuietLog()
  // Who is signed in on the phone, and the device token the server binds to that account (one phone, so one token per account).
  const who: { account: string | null } = { account: 'acctA' }
  const client = new ServerClient({ http: server, clock, baseUrl: () => 'https://rocks.example.org', token: async () => `tok-${who.account ?? 'none'}`, appVersion: '1.0.0', platform: 'android' })
  const outbox = new ReportOutbox({ store, clock, api: createServerApi(client), log, account: () => who.account })
  return { clock, server, store, log, outbox, who }
}
type H = ReturnType<typeof make>

function report(n: number, over: Record<string, unknown> = {}): Report {
  const base = readFixture<Record<string, unknown>>('reports/valid/minimal.json')
  const id = `01a25518-8500-7c3a-9d4e-5a1b2c3d${(0x4e00 + n).toString(16)}`
  const r = validateReport({ ...base, id, place: { ...(base.place as object), id: `plaques-${n}` }, ...over }, { nowMs: NOW })
  if (!r.ok) throw new Error(JSON.stringify(r))
  return r.report
}
const ids = (rows: { clientId: string }[]) => rows.map((r) => r.clientId.slice(-4))

async function failure(p: Promise<unknown>): Promise<ServerError> {
  try {
    await p
  } catch (e) {
    if (e instanceof ServerError) return e
    throw e
  }
  throw new Error('expected a ServerError')
}

describe('ReportOutbox: saving', () => {
  it('CU-OUTBOX-01 enqueue stores the canonical text as the body and the place snapshot, state queued [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    expect(await h.outbox.enqueue(r)).toEqual({ ok: true })
    const row = await h.store.getReport(r.id)
    expect(row).toMatchObject({ clientId: r.id, placeId: 'plaques-1', state: 'queued', body: canonicalise(r), snapName: 'Blue plaque, Ada Lovelace', snapLayer: 'plaques', snapLat5: 5150730, snapLon5: -12760, attempts: 0, createdAt: NOW })
  })

  it('CU-OUTBOX-02 a report the server would refuse is not stored [REQ-08]', async () => {
    const h = make()
    const bad = { ...report(1), day: '2020-01-01' } as Report
    const res = await h.outbox.enqueue(bad)
    expect(res).toMatchObject({ ok: false, field: 'day', reason: 'too_old' })
    expect(h.store.rows.size).toBe(0)
  })

  it('CU-OUTBOX-03 the same id with the same content again is a no-op; with other content it is refused [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    expect(await h.outbox.enqueue(r)).toEqual({ ok: true })
    expect(h.store.rows.size).toBe(1)
    const changed = { ...r, note: 'Something else.' } as Report
    expect(await h.outbox.enqueue(changed)).toMatchObject({ ok: false, reason: 'id_in_use' })
    expect(JSON.parse((await h.store.getReport(r.id))!.body)).not.toHaveProperty('note')
  })

  it('CU-OUTBOX-04 a draft is kept but never sent, editable until queued [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.saveDraft(r)
    expect((await h.store.getReport(r.id))!.state).toBe('draft')
    const edited = { ...r, note: 'Moss on the lower half.', outcome: 'not_looked' } as Report
    expect(await h.outbox.updateDraft(edited)).toEqual({ ok: true })
    expect(JSON.parse((await h.store.getReport(r.id))!.body).note).toBe('Moss on the lower half.')
    const run = await h.outbox.sendDue()
    expect(run).toEqual({ sent: 0, failed: 0, withdrawn: 0 })
    expect(h.server.requests).toHaveLength(0)
    expect(await h.outbox.queue(r.id)).toEqual({ ok: true })
    expect((await h.store.getReport(r.id))!.state).toBe('queued')
    expect(await h.outbox.updateDraft(edited)).toMatchObject({ ok: false, reason: 'not_a_draft' })
  })

  it('CU-OUTBOX-05 a draft that is not valid cannot be queued [REQ-08]', async () => {
    const h = make()
    const r = { ...report(1), outcome: 'found', condition: 'fair' } as Report
    await h.outbox.saveDraft(r)
    const broken = { ...r, day: '2030-01-01' } as Report
    await h.outbox.updateDraft(broken)
    expect(await h.outbox.queue(r.id)).toMatchObject({ ok: false, field: 'day' })
    expect((await h.store.getReport(r.id))!.state).toBe('draft')
  })
})

describe('ReportOutbox: sending', () => {
  it('CU-OUTBOX-10 sends oldest first, one at a time, and marks each sent with the server id [REQ-08]', async () => {
    const h = make()
    for (const n of [1, 2, 3]) {
      await h.outbox.enqueue(report(n))
      h.clock.advance(1000)
    }
    const run = await h.outbox.sendDue()
    expect(run).toEqual({ sent: 3, failed: 0, withdrawn: 0 })
    expect(h.server.requests.map((r) => JSON.parse(r.body!).place.id)).toEqual(['plaques-1', 'plaques-2', 'plaques-3'])
    const rows = await h.store.listReports({ limit: 10 })
    expect(rows.every((r) => r.state === 'sent' && r.serverId === r.clientId && r.sentAt !== null && r.attempts === 1 && r.lastError === null)).toBe(true)
  })

  it('CU-OUTBOX-11 the body sent is the stored body, byte for byte [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    await h.outbox.sendDue()
    expect(h.server.requests[0]!.body).toBe((await h.store.getReport(r.id))!.body)
  })

  it('CU-OUTBOX-12 outbox sends once after lost answer: the retry makes no second report [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    h.server.loseAnswers = 1
    const e = await failure(h.outbox.sendDue())
    expect(e.kind).toBe('timeout')
    expect(e.retryable).toBe(true)
    expect(h.server.activeCount()).toBe(1) // the server stored it though the answer was lost
    const row1 = (await h.store.getReport(r.id))!
    expect(row1).toMatchObject({ state: 'queued', attempts: 1 })
    expect(parseLastError(row1.lastError)).toMatchObject({ code: 'timeout' })
    const run = await h.outbox.sendDue()
    expect(run.sent).toBe(1)
    expect(h.server.activeCount()).toBe(1)
    expect(h.server.stored.size).toBe(1)
    expect((await h.store.getReport(r.id))!).toMatchObject({ state: 'sent', attempts: 2, lastError: null })
  })

  it('CU-OUTBOX-13 a row found sending at start is treated as unsent and sent again by its id [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    await h.store.updateReport(r.id, { state: 'sending', attempts: 1 }, NOW)
    const run = await h.outbox.sendDue()
    expect(run.sent).toBe(1)
    expect(h.server.stored.size).toBe(1)
  })

  it('CU-OUTBOX-14 a retryable failure leaves the row queued, stops the run and keeps the order [REQ-05][REQ-08]', async () => {
    const h = make()
    for (const n of [1, 2]) {
      await h.outbox.enqueue(report(n))
      h.clock.advance(1000)
    }
    h.server.scripted.push({ status: 500, headers: {}, text: JSON.stringify({ error: 'internal' }) })
    const e = await failure(h.outbox.sendDue())
    expect(e.kind).toBe('server')
    expect(h.server.requests).toHaveLength(1)
    const rows = await h.store.listReports({ limit: 10 })
    expect(rows.map((r) => r.state)).toEqual(['queued', 'queued'])
    h.server.requests.length = 0
    await h.outbox.sendDue()
    expect(h.server.requests.map((r) => JSON.parse(r.body!).place.id)).toEqual(['plaques-1', 'plaques-2'])
  })

  it('CU-OUTBOX-15 a permanent refusal fails that one report with the error and the others still go [REQ-08]', async () => {
    const h = make()
    for (const n of [1, 2]) {
      await h.outbox.enqueue(report(n))
      h.clock.advance(1000)
    }
    h.server.scripted.push({ status: 422, headers: {}, text: JSON.stringify({ error: 'invalid', field: 'note', reason: 'bad_length' }) })
    const run = await h.outbox.sendDue()
    expect(run).toEqual({ sent: 1, failed: 1, withdrawn: 0 })
    const first = (await h.store.getReport(report(1).id))!
    expect(first.state).toBe('failed')
    expect(parseLastError(first.lastError)).toMatchObject({ code: 'invalid', status: 422, field: 'note', reason: 'bad_length' })
    expect((await h.store.getReport(report(2).id))!.state).toBe('sent')
    h.server.requests.length = 0
    await h.outbox.sendDue()
    expect(h.server.requests).toHaveLength(0) // a failed report is never retried by itself
  })

  it('CU-OUTBOX-16 the outbox follows D-API-10 for every row of error-codes.json [REQ-08]', async () => {
    const fx = readFixture<{ errors: { status: number; error: string; action: string; field: boolean; retryAfter: boolean }[] }>('auth/error-codes.json')
    for (const row of fx.errors) {
      const h = make()
      const r = report(1)
      await h.outbox.enqueue(r)
      const body: Record<string, unknown> = { error: row.error }
      if (row.field) Object.assign(body, { field: 'f', reason: row.error === 'invalid' ? 'bad_value' : 'missing' })
      if (row.retryAfter) body.retryAfterS = 5
      h.server.scripted.push({ status: row.status, headers: {}, text: JSON.stringify(body) })
      const stored = async () => (await h.store.getReport(r.id))!
      if (row.action === 'permanent') {
        const run = await h.outbox.sendDue()
        expect(run.failed, `${row.status} ${row.error}`).toBe(1)
        const s = await stored()
        expect(s.state, row.error).toBe('failed')
        expect(parseLastError(s.lastError)).toMatchObject({ code: row.error, status: row.status })
      } else {
        const e = await failure(h.outbox.sendDue())
        expect(e.action, row.error).toBe(row.action)
        const s = await stored()
        expect(s.state, `${row.status} ${row.error} stays queued`).toBe('queued')
        expect(parseLastError(s.lastError), row.error).toMatchObject({ code: row.error, status: row.status })
      }
    }
  })

  it('CU-OUTBOX-17 an answer that is not JSON counts as a lost answer: queued and retried [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    h.server.scripted.push({ status: 200, headers: {}, text: '<html>Sign in to the wifi</html>' })
    const e = await failure(h.outbox.sendDue())
    expect(e.kind).toBe('bad_response')
    expect((await h.store.getReport(r.id))!.state).toBe('queued')
    expect((await h.outbox.sendDue()).sent).toBe(1)
  })

  it('CU-OUTBOX-18 an unreachable server leaves everything queued, attempts counted [REQ-05]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    h.server.scripted.push()
    const original = h.server.request.bind(h.server)
    h.server.request = async () => {
      throw new TransportError('unreachable', 'no route')
    }
    expect((await failure(h.outbox.sendDue())).kind).toBe('unreachable')
    expect((await failure(h.outbox.sendDue())).kind).toBe('unreachable')
    expect(await h.store.getReport(r.id)).toMatchObject({ state: 'queued', attempts: 2 })
    h.server.request = original
    expect((await h.outbox.sendDue()).sent).toBe(1)
  })

  it('CU-OUTBOX-19 a report written by a newer app is kept for the update, and queued again after it [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    h.server.scripted.push({ status: 422, headers: {}, text: JSON.stringify({ error: 'invalid', field: 'v', reason: 'report_version_unsupported' }) })
    const run = await h.outbox.sendDue()
    expect(run.failed).toBe(1)
    const row = (await h.store.getReport(r.id))!
    expect(reportStatus(row, { signedIn: true, configured: true })).toBe('update_needed')
    expect(await h.outbox.requeueUpdateNeeded()).toBe(1)
    expect((await h.store.getReport(r.id))!).toMatchObject({ state: 'queued', lastError: null })
    expect((await h.outbox.sendDue()).sent).toBe(1)
  })

  it('CU-OUTBOX-20 a corrupt stored body fails that row locally and does not stop the others [REQ-08]', async () => {
    const h = make()
    await h.outbox.enqueue(report(1))
    h.clock.advance(1000)
    await h.outbox.enqueue(report(2))
    await h.store.updateReport(report(1).id, { body: '{not json' }, NOW)
    const run = await h.outbox.sendDue()
    expect(run).toEqual({ sent: 1, failed: 1, withdrawn: 0 })
    expect(parseLastError((await h.store.getReport(report(1).id))!.lastError)).toMatchObject({ code: 'local_corrupt' })
  })
})

describe('ReportOutbox: needs sign-in, status and counts', () => {
  it('CU-OUTBOX-30 not_signed_in keeps the item queued and says so; after sign-in the next run sends it [REQ-07][REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    h.server.scripted.push({ status: 403, headers: {}, text: JSON.stringify({ error: 'not_signed_in' }) })
    const e = await failure(h.outbox.sendDue())
    expect(e.action).toBe('sign_in')
    const row = (await h.store.getReport(r.id))!
    expect(row.state).toBe('queued')
    expect(reportStatus(row, { signedIn: true, configured: true })).toBe('needs_sign_in')
    expect((await h.outbox.sendDue()).sent).toBe(1)
    expect(reportStatus((await h.store.getReport(r.id))!, { signedIn: true, configured: true })).toBe('sent')
  })

  it('CU-OUTBOX-31 reportStatus gives one status for every row and context [REQ-08]', () => {
    const row = (state: string, lastError: string | null = null) => ({ state, lastError }) as never
    const ok = { signedIn: true, configured: true }
    expect(reportStatus(row('draft'), ok)).toBe('draft')
    expect(reportStatus(row('queued'), ok)).toBe('queued')
    expect(reportStatus(row('queued'), { signedIn: false, configured: true })).toBe('needs_sign_in')
    expect(reportStatus(row('queued'), { signedIn: true, configured: false })).toBe('no_server')
    expect(reportStatus(row('queued'), { signedIn: false, configured: false })).toBe('no_server')
    expect(reportStatus(row('sending'), ok)).toBe('sending')
    expect(reportStatus(row('sent'), ok)).toBe('sent')
    expect(reportStatus(row('failed', JSON.stringify({ code: 'invalid', status: 422, reason: 'bad_length', at: 1 })), ok)).toBe('failed')
    expect(reportStatus(row('queued', JSON.stringify({ code: 'upgrade_required', status: 426, at: 1 })), ok)).toBe('update_needed')
    expect(reportStatus(row('withdrawing'), ok)).toBe('withdrawing')
    expect(reportStatus(row('withdrawn'), ok)).toBe('withdrawn')
  })

  it('CU-OUTBOX-32 parseLastError reads what the outbox wrote and nothing else [REQ-08]', () => {
    expect(parseLastError(null)).toBeNull()
    expect(parseLastError('not json')).toBeNull()
    expect(parseLastError('[]')).toBeNull()
    expect(parseLastError('{"x":1}')).toBeNull()
    expect(parseLastError('{"code":"invalid","at":5}')).toEqual({ code: 'invalid', at: 5 })
  })

  it('CU-OUTBOX-33 pendingCount counts what a send could still do, for the tick [REQ-05]', async () => {
    const h = make()
    expect(await h.outbox.pendingCount()).toBe(0)
    await h.outbox.enqueue(report(1))
    await h.outbox.saveDraft(report(2))
    expect(await h.outbox.pendingCount()).toBe(1)
    await h.outbox.sendDue()
    expect(await h.outbox.pendingCount()).toBe(0)
    await h.outbox.withdraw(report(1).id)
    expect(await h.outbox.pendingCount()).toBe(1)
  })
})

describe('ReportOutbox: withdrawing and discarding', () => {
  it('CU-OUTBOX-40 withdrawing a report never tried is local: it is not sent and nothing is asked of the server [REQ-14]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    await h.outbox.withdraw(r.id)
    expect((await h.store.getReport(r.id))!.state).toBe('withdrawn')
    await h.outbox.sendDue()
    expect(h.server.requests).toHaveLength(0)
  })

  it('CU-OUTBOX-41 withdrawing a sent report asks the server, and a 404 counts as done [REQ-14]', async () => {
    const h = make()
    const a = report(1)
    const b = report(2)
    await h.outbox.enqueue(a)
    h.clock.advance(1000)
    await h.outbox.enqueue(b)
    await h.outbox.sendDue()
    await h.outbox.withdraw(a.id)
    await h.outbox.withdraw(b.id)
    expect((await h.store.getReport(a.id))!.state).toBe('withdrawing')
    h.server.requests.length = 0
    h.server.stored.delete(b.id) // the server has no such report: 404
    const run = await h.outbox.sendDue()
    expect(run.withdrawn).toBe(2)
    expect(h.server.requests.map((q) => q.method)).toEqual(['DELETE', 'DELETE'])
    expect((await h.store.getReport(a.id))!.state).toBe('withdrawn')
    expect((await h.store.getReport(b.id))!.state).toBe('withdrawn')
    expect(h.server.activeCount()).toBe(0)
  })

  it('CU-OUTBOX-42 a withdrawal that cannot reach the server stays until it can [REQ-14]', async () => {
    const h = make()
    const a = report(1)
    await h.outbox.enqueue(a)
    await h.outbox.sendDue()
    await h.outbox.withdraw(a.id)
    h.server.scripted.push({ status: 503, headers: { 'retry-after': '2' }, text: '' })
    const e = await failure(h.outbox.sendDue())
    expect(e.action).toBe('wait_retry_after')
    expect((await h.store.getReport(a.id))!.state).toBe('withdrawing')
    expect((await h.outbox.sendDue()).withdrawn).toBe(1)
  })

  it('CU-OUTBOX-43 a report that was sent but whose answer was lost is withdrawn through the server too [REQ-14]', async () => {
    const h = make()
    const a = report(1)
    await h.outbox.enqueue(a)
    h.server.loseAnswers = 1
    await failure(h.outbox.sendDue())
    await h.outbox.withdraw(a.id)
    expect((await h.store.getReport(a.id))!.state).toBe('withdrawing')
    await h.outbox.sendDue()
    expect(h.server.activeCount()).toBe(0)
  })

  it('CU-OUTBOX-44 a draft is deleted when withdrawn [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.saveDraft(r)
    await h.outbox.withdraw(r.id)
    expect(await h.store.getReport(r.id)).toBeNull()
  })

  it('CU-OUTBOX-45 discarding a failed report removes it; discarding anything else is refused [REQ-08]', async () => {
    const h = make()
    const a = report(1)
    const b = report(2)
    await h.outbox.enqueue(a)
    h.clock.advance(1000)
    await h.outbox.enqueue(b)
    h.server.scripted.push({ status: 422, headers: {}, text: JSON.stringify({ error: 'invalid', field: 'day', reason: 'too_old' }) })
    await h.outbox.sendDue()
    expect(await h.outbox.discard(a.id)).toBe(true)
    expect(await h.store.getReport(a.id)).toBeNull()
    expect(await h.outbox.discard(b.id)).toBe(false)
    expect(await h.store.getReport(b.id)).not.toBeNull()
    expect(await h.outbox.discard('nope')).toBe(false)
  })
})

describe('ReportOutbox: one phone, two accounts (decision I-35)', () => {
  it('CU-OUTBOX-50 a report is written under the signed-in account and is never sent while another account is signed in; it goes when its own account is back [REQ-14][REQ-08][REQ-07]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    expect((await h.store.getReport(r.id))!.account).toBe('acctA')
    h.who.account = null
    expect(await h.outbox.sendDue()).toEqual({ sent: 0, failed: 0, withdrawn: 0 })
    h.who.account = 'acctB'
    expect(await h.outbox.pendingCount()).toBe(0)
    expect(await h.outbox.sendDue()).toEqual({ sent: 0, failed: 0, withdrawn: 0 })
    expect(h.server.requests).toHaveLength(0)
    expect((await h.store.getReport(r.id))!).toMatchObject({ state: 'queued', account: 'acctA' })
    h.who.account = 'acctA'
    expect(await h.outbox.pendingCount()).toBe(1)
    expect((await h.outbox.sendDue()).sent).toBe(1)
    expect(h.server.requests.map((q) => q.headers?.authorization)).toEqual(['Bearer tok-acctA'])
  })

  it('CU-OUTBOX-51 a withdrawal is not sent while a different account is signed in, and reaches the server when its author is back [REQ-14][REQ-08]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    await h.outbox.sendDue()
    await h.outbox.withdraw(r.id)
    h.who.account = 'acctB'
    h.server.requests.length = 0
    await h.outbox.sendDue()
    expect(h.server.requests).toHaveLength(0)
    expect((await h.store.getReport(r.id))!.state).toBe('withdrawing')
    h.who.account = 'acctA'
    expect((await h.outbox.sendDue()).withdrawn).toBe(1)
    expect((await h.store.getReport(r.id))!.state).toBe('withdrawn')
    expect(h.server.activeCount()).toBe(0)
  })

  it('CU-OUTBOX-52 a "not found" is taken as done only when the account did not change while the request was out [REQ-14]', async () => {
    const h = make()
    const r = report(1)
    await h.outbox.enqueue(r)
    await h.outbox.sendDue()
    await h.outbox.withdraw(r.id)
    // The phone is switched to B while the DELETE is on its way: the server answers for B (404, not B's report).
    const real = h.server.request.bind(h.server)
    h.server.request = async (q) => {
      h.who.account = 'acctB'
      return real({ ...q, headers: { ...q.headers, authorization: 'Bearer tok-acctB' } })
    }
    expect((await h.outbox.sendDue()).withdrawn).toBe(0)
    expect((await h.store.getReport(r.id))!.state).toBe('withdrawing')
    h.server.request = real
    h.who.account = 'acctA'
    expect((await h.outbox.sendDue()).withdrawn).toBe(1)
    expect(h.server.activeCount()).toBe(0)
  })

  it('CU-OUTBOX-53 a report of no account (written before the rule) is claimed by the account that sends it [REQ-08]', async () => {
    const h = make()
    const r = report(1)
    h.who.account = null
    await h.outbox.enqueue(r)
    expect((await h.store.getReport(r.id))!.account).toBeNull()
    h.who.account = 'acctB'
    expect((await h.outbox.sendDue()).sent).toBe(1)
    expect((await h.store.getReport(r.id))!.account).toBe('acctB')
  })
})
