import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import type { Report } from '../api/types'
import { canonicalise } from '../reports/canonical'
import { ReportOutbox } from '../reports/outbox'
import { FakeReportsServer, MemoryReportStore } from '../reports/outbox.testkit'
import { validateReport } from '../reports/validate'
import { FakeClock } from '../ports/fakes'
import { createServerApi } from '../server/api'
import { ServerClient } from '../server/client'
import { DEFAULT_SYNC_DELAYS, SyncEngine } from './engine'
import { FakeLife, FakeNetwork, QuietLog } from './engine.testkit'
import { OutboxJob } from './jobs'

const NOW = 1796731200000

function setup(o: { signedIn?: boolean } = {}) {
  const clock = new FakeClock({ nowMs: NOW })
  const server = new FakeReportsServer(() => clock.now())
  const store = new MemoryReportStore()
  const log = new QuietLog()
  const client = new ServerClient({ http: server, clock, baseUrl: () => 'https://rocks.example.org', token: async () => 'tok', appVersion: '1.0.0', platform: 'android' })
  const state = { signedIn: o.signedIn ?? true }
  const outbox = new ReportOutbox({ store, clock, api: createServerApi(client), log, account: () => (state.signedIn ? 'acct-1' : null) })
  const network = new FakeNetwork()
  const engine = new SyncEngine({
    clock, network, appLife: new FakeLife(), jobs: [new OutboxJob(outbox)], log, rand: () => 0.5, delays: DEFAULT_SYNC_DELAYS,
    configured: () => true, signedIn: () => state.signedIn,
  })
  return { clock, server, store, outbox, network, engine, state }
}

function report(n: number): Report {
  const base = readFixture<Record<string, unknown>>('reports/valid/minimal.json')
  const r = validateReport({ ...base, id: `01a25518-8500-7c3a-9d4e-5a1b2c3d${(0x4e00 + n).toString(16)}` }, { nowMs: NOW })
  if (!r.ok) throw new Error('fixture')
  return r.report
}

describe('the engine with the outbox job', () => {
  it('CU-INTEG-01 a lost answer is retried by the engine timer and the server still holds one report [REQ-08]', async () => {
    const h = setup()
    const r = report(1)
    await h.outbox.enqueue(r)
    h.server.loseAnswers = 1
    h.engine.start()
    await h.engine.idle()
    expect(h.server.activeCount()).toBe(1)
    expect((await h.store.getReport(r.id))!.state).toBe('queued')
    expect(h.engine.status().retryAt).toBe(NOW + 30000)
    h.clock.advance(30000)
    await h.engine.idle()
    expect((await h.store.getReport(r.id))!).toMatchObject({ state: 'sent', attempts: 2 })
    expect(h.server.stored.size).toBe(1)
    expect(h.server.requests.map((q) => q.body)).toEqual([canonicalise(r), canonicalise(r)])
  })

  it('CU-INTEG-02 offline the report waits without an attempt; going online sends it [REQ-05][REQ-08]', async () => {
    const h = setup()
    h.network.set({ online: false, type: 'none' })
    const r = report(1)
    await h.outbox.enqueue(r)
    h.engine.start()
    await h.engine.idle()
    expect(h.server.requests).toHaveLength(0)
    expect((await h.store.getReport(r.id))!.attempts).toBe(0)
    h.network.set({ online: true, type: 'wifi' })
    await h.engine.idle()
    expect((await h.store.getReport(r.id))!.state).toBe('sent')
  })

  it('CU-INTEG-03 signed out the report waits; manual after sign-in sends it [REQ-07][REQ-08]', async () => {
    const h = setup({ signedIn: false })
    const r = report(1)
    await h.outbox.enqueue(r)
    h.engine.start()
    await h.engine.idle()
    expect(h.server.requests).toHaveLength(0)
    h.state.signedIn = true
    h.engine.trigger('manual')
    await h.engine.idle()
    expect((await h.store.getReport(r.id))!.state).toBe('sent')
  })

  it('CU-INTEG-04 a report saved while the engine runs is picked up by the enqueue trigger [REQ-08]', async () => {
    const h = setup()
    h.engine.start()
    await h.engine.idle()
    await h.outbox.enqueue(report(1))
    h.engine.trigger('enqueue')
    h.clock.advance(DEFAULT_SYNC_DELAYS.syncEnqueueDebounceMs)
    await h.engine.idle()
    expect(h.server.activeCount()).toBe(1)
  })

  it('CU-INTEG-05 the tick finds queued reports when no other trigger came [REQ-05][REQ-08]', async () => {
    const h = setup()
    h.engine.start()
    await h.engine.idle()
    await h.outbox.enqueue(report(1))
    h.clock.advance(DEFAULT_SYNC_DELAYS.syncTickMs)
    await h.engine.idle()
    expect(h.server.activeCount()).toBe(1)
  })
})
