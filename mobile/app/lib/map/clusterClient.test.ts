import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { ClusterClient } from './clusterClient'
import type { Transport } from './clusterClient'
import { createInlineTransport } from './transports'
import { ITEM_STRIDE, unpackItems } from './protocol'
import type { Bbox, FromWorker, ToWorker } from './protocol'
import { buildPoints, gridSeeds, openFilter } from './testkit'

const WORLD: Bbox = [-11, 49, 3, 61]
const GRID = gridSeeds(5, 5138000, -236000, 50)

/** A transport the test drives: it records what was posted and delivers replies when told. */
class Scripted implements Transport {
  posted: ToWorker[] = []
  closed = false
  private onMessage: (m: FromWorker) => void = () => undefined
  private onFail: (e: Error) => void = () => undefined
  post(msg: ToWorker): void {
    this.posted.push(msg)
  }
  listen(onMessage: (m: FromWorker) => void, onFail: (e: Error) => void): void {
    this.onMessage = onMessage
    this.onFail = onFail
  }
  close(): void {
    this.closed = true
  }
  reply(m: FromWorker): void {
    this.onMessage(m)
  }
  fail(e = new Error('boom')): void {
    this.onFail(e)
  }
  last<T extends ToWorker['t']>(t: T): Extract<ToWorker, { t: T }> {
    const found = [...this.posted].reverse().find((m) => m.t === t)
    if (!found) throw new Error(`nothing of type ${t} was posted`)
    return found as Extract<ToWorker, { t: T }>
  }
}

function setup(over: { worker?: (() => Transport) | null; inline?: () => Transport } = {}) {
  const clock = new FakeClock()
  const worker = new Scripted()
  const logs: string[] = []
  const inline = new Scripted()
  const client = new ClusterClient({
    clock,
    makeWorker: over.worker === undefined ? () => worker : over.worker,
    makeInline: over.inline ?? (() => inline),
    log: (level, msg) => logs.push(`${level}: ${msg}`),
    initTimeoutMs: 1000,
  })
  return { clock, worker, inline, client, logs }
}

async function ready(s: ReturnType<typeof setup>): Promise<void> {
  const p = s.client.init(buildPoints(GRID), 8)
  s.worker.reply({ t: 'ready', n: 25, ms: 3 })
  await p
}

describe('ClusterClient', () => {
  it('CU-CLIENT-01 sends init with a copy of the file, so the original stays for a fallback, and resolves on ready [REQ-03]', async () => {
    const s = setup()
    const bytes = buildPoints(GRID)
    const p = s.client.init(bytes, 8)
    const sent = s.worker.last('init')
    expect(sent.layerCount).toBe(8)
    expect(sent.points).not.toBe(bytes)
    expect(sent.points.byteLength).toBe(bytes.byteLength)
    expect(bytes.byteLength).toBeGreaterThan(0) // still attached
    s.worker.reply({ t: 'ready', n: 25, ms: 3 })
    await expect(p).resolves.toEqual({ n: 25, ms: 3 })
    expect(s.client.mode).toBe('worker')
  })

  it('CU-CLIENT-02 resolves the filter promise only for the reply of its own epoch [REQ-04]', async () => {
    const s = setup()
    await ready(s)
    const a = s.client.filter(openFilter())
    const first = s.worker.last('filter')
    const b = s.client.filter(openFilter(8, { layers: [1] }))
    const second = s.worker.last('filter')
    expect(second.epoch).toBe(first.epoch + 1)
    await expect(a).resolves.toBeNull() // superseded at once
    s.worker.reply({ t: 'filtered', epoch: first.epoch, passing: 99, ms: 1 }) // stale
    s.worker.reply({ t: 'filtered', epoch: second.epoch, passing: 12, ms: 2 })
    await expect(b).resolves.toEqual({ passing: 12, ms: 2 })
  })

  it('CU-CLIENT-03 lets the latest clusters request win and drops an older reply [REQ-03]', async () => {
    const s = setup()
    await ready(s)
    void s.client.filter(openFilter())
    s.worker.reply({ t: 'filtered', epoch: s.worker.last('filter').epoch, passing: 25, ms: 1 })
    const one = s.client.clusters(WORLD, 5)
    const m1 = s.worker.last('clusters')
    const two = s.client.clusters(WORLD, 6)
    const m2 = s.worker.last('clusters')
    expect(m2.seq).toBe(m1.seq + 1)
    expect(m2.epoch).toBe(m1.epoch)
    await expect(one).resolves.toBeNull()
    s.worker.reply({ t: 'clusters', seq: m1.seq, epoch: m1.epoch, items: new Float64Array(ITEM_STRIDE), total: 1 })
    s.worker.reply({ t: 'clusters', seq: m2.seq, epoch: m2.epoch, items: new Float64Array(2 * ITEM_STRIDE), total: 2 })
    const r = await two
    expect(r?.total).toBe(2)
  })

  it('CU-CLIENT-04 drops a clusters reply of an older epoch and resolves the waiting request with nothing [REQ-04]', async () => {
    const s = setup()
    await ready(s)
    void s.client.filter(openFilter())
    const e1 = s.worker.last('filter').epoch
    const p = s.client.clusters(WORLD, 5)
    const m = s.worker.last('clusters')
    expect(m.epoch).toBe(e1)
    void s.client.filter(openFilter(8, { layers: [2] }))
    await expect(p).resolves.toBeNull()
    s.worker.reply({ t: 'clusters', seq: m.seq, epoch: m.epoch, items: new Float64Array(ITEM_STRIDE), total: 1 })
    // a request after the new filter carries the new epoch and gets through
    const q = s.client.clusters(WORLD, 5)
    const m2 = s.worker.last('clusters')
    expect(m2.epoch).toBe(e1 + 1)
    s.worker.reply({ t: 'clusters', seq: m2.seq, epoch: m2.epoch, items: new Float64Array(0), total: 0 })
    expect((await q)?.total).toBe(0)
  })

  it('CU-CLIENT-05 numbers expand requests apart from clusters requests and answers null for a stale one [REQ-03]', async () => {
    const s = setup()
    await ready(s)
    void s.client.filter(openFilter())
    const p = s.client.expand(77)
    const m = s.worker.last('expand')
    expect(m.clusterId).toBe(77)
    s.worker.reply({ t: 'expandZoom', seq: m.seq, epoch: m.epoch, zoom: 9 })
    await expect(p).resolves.toBe(9)
    const q = s.client.expand(78)
    void s.client.filter(openFilter())
    await expect(q).resolves.toBeNull()
  })

  it('CU-CLIENT-06 answers -1 from the worker (a cluster that is gone) as null [REQ-03]', async () => {
    const s = setup()
    await ready(s)
    void s.client.filter(openFilter())
    const p = s.client.expand(5)
    const m = s.worker.last('expand')
    s.worker.reply({ t: 'expandZoom', seq: m.seq, epoch: m.epoch, zoom: -1 })
    await expect(p).resolves.toBeNull()
  })

  it('CU-CLIENT-07 falls back to the main-thread engine when the worker says error, replaying init, the filter and the waiting request [REQ-03]', async () => {
    const s = setup()
    const bytes = buildPoints(GRID)
    const init = s.client.init(bytes, 8)
    s.worker.reply({ t: 'ready', n: 25, ms: 1 })
    await init
    void s.client.filter(openFilter())
    const f = s.worker.last('filter')
    const p = s.client.clusters(WORLD, 14)
    const m = s.worker.last('clusters')
    s.worker.reply({ t: 'error', where: 'clusters', message: 'out of memory' })
    expect(s.worker.closed).toBe(true)
    expect(s.client.mode).toBe('inline')
    expect(s.logs).toEqual([expect.stringContaining('out of memory')])
    expect(s.inline.posted.map((x) => x.t)).toEqual(['init', 'filter', 'clusters'])
    expect(s.inline.last('filter').epoch).toBe(f.epoch)
    expect(s.inline.last('clusters').seq).toBe(m.seq)
    expect(s.inline.last('init').points.byteLength).toBe(bytes.byteLength)
    s.inline.reply({ t: 'ready', n: 25, ms: 1 })
    s.inline.reply({ t: 'filtered', epoch: f.epoch, passing: 25, ms: 1 })
    s.inline.reply({ t: 'clusters', seq: m.seq, epoch: m.epoch, items: new Float64Array(ITEM_STRIDE), total: 1 })
    expect((await p)?.total).toBe(1)
  })

  it('CU-CLIENT-08 falls back when the worker cannot be made or dies, and when it does not become ready in time [REQ-03]', async () => {
    const none = setup({ worker: () => { throw new Error('no Worker here') } })
    void none.client.init(buildPoints(GRID), 8)
    expect(none.client.mode).toBe('inline')
    expect(none.inline.last('init').layerCount).toBe(8)

    const died = setup()
    await ready(died)
    died.worker.fail()
    expect(died.client.mode).toBe('inline')

    const slow = setup()
    void slow.client.filter(openFilter())
    void slow.client.init(buildPoints(GRID), 8)
    slow.clock.advance(999)
    expect(slow.client.mode).toBe('worker')
    slow.clock.advance(1)
    expect(slow.client.mode).toBe('inline')
    expect(slow.logs[0]).toContain('did not become ready')
    expect(slow.inline.posted.map((m) => m.t)).toEqual(['init', 'filter']) // one filter, not two
  })

  it('CU-CLIENT-09 does not fall back for a ready that came in time, and the timer is gone [REQ-03]', async () => {
    const s = setup()
    await ready(s)
    s.clock.advance(60_000)
    expect(s.client.mode).toBe('worker')
  })

  it('CU-CLIENT-10 rejects init when the main-thread engine also refuses the file [REQ-03]', async () => {
    const s = setup({ worker: null, inline: () => createInlineTransport(() => 0) })
    await expect(s.client.init(new ArrayBuffer(10), 8)).rejects.toThrow(/points file/)
  })

  it('CU-CLIENT-11 works end to end on the main-thread engine: init, filter, clusters, expand [REQ-03]', async () => {
    const s = setup({ worker: null, inline: () => createInlineTransport(() => 0) })
    await expect(s.client.init(buildPoints(GRID), 8)).resolves.toMatchObject({ n: 25 })
    await expect(s.client.filter(openFilter())).resolves.toMatchObject({ passing: 25 })
    const r = await s.client.clusters(WORLD, 14)
    expect(unpackItems((r as { items: Float64Array }).items)).toHaveLength(25)
    const c = await s.client.clusters(WORLD, 3)
    const cluster = unpackItems((c as { items: Float64Array }).items)[0] as { kind: string; id: number }
    expect(cluster.kind).toBe('cluster')
    expect(await s.client.expand(cluster.id)).toBeGreaterThan(3)
  })

  it('CU-CLIENT-13 sends a filter given before init straight after the init, on the worker and on the main thread [REQ-04]', async () => {
    const s = setup()
    const f = s.client.filter(openFilter(8, { layers: [2] }))
    expect(s.worker.posted).toEqual([])
    void s.client.init(buildPoints(GRID), 8)
    expect(s.worker.posted.map((m) => m.t)).toEqual(['init', 'filter'])
    s.worker.reply({ t: 'filtered', epoch: s.worker.last('filter').epoch, passing: 3, ms: 1 })
    await expect(f).resolves.toMatchObject({ passing: 3 })

    const i = setup({ worker: null })
    void i.client.filter(openFilter())
    void i.client.init(buildPoints(GRID), 8)
    expect(i.inline.posted.map((m) => m.t)).toEqual(['init', 'filter'])
  })

  it('CU-CLIENT-14 sends a clusters request made before init after the init, and answers it [REQ-03]', async () => {
    const s = setup()
    const p = s.client.clusters(WORLD, 5)
    void s.client.init(buildPoints(GRID), 8)
    expect(s.worker.posted.map((m) => m.t)).toEqual(['init', 'clusters'])
    const m = s.worker.last('clusters')
    s.worker.reply({ t: 'clusters', seq: m.seq, epoch: m.epoch, items: new Float64Array(0), total: 0 })
    expect((await p)?.total).toBe(0)
  })

  it('CU-CLIENT-15 a new points file (the places were updated) goes to the same worker; requests for the old index are answered with nothing [REQ-05][REQ-03]', async () => {
    const s = setup()
    await ready(s)
    void s.client.filter(openFilter())
    const stale = s.client.clusters(WORLD, 5)
    const next = buildPoints(gridSeeds(3, 5138000, -236000, 50))
    const p = s.client.reload(next, 8)
    await expect(stale).resolves.toBeNull()
    const sent = s.worker.last('init')
    expect(sent.points.byteLength).toBe(next.byteLength)
    expect(sent.points).not.toBe(next)
    s.worker.reply({ t: 'ready', n: 9, ms: 1 })
    await expect(p).resolves.toEqual({ n: 9, ms: 1 })
    expect(s.client.mode).toBe('worker')

    // on the main-thread engine, end to end: the new file's places are what a filter and clusters find
    const i = setup({ worker: null, inline: () => createInlineTransport(() => 0) })
    await i.client.init(buildPoints(GRID), 8)
    await i.client.filter(openFilter())
    await expect(i.client.reload(buildPoints(gridSeeds(3, 5138000, -236000, 50)), 8)).resolves.toMatchObject({ n: 9 })
    await expect(i.client.filter(openFilter())).resolves.toMatchObject({ passing: 9 })
    const r = await i.client.clusters(WORLD, 14)
    expect(unpackItems((r as { items: Float64Array }).items)).toHaveLength(9)
    // never started: a reload is the first init
    const fresh = setup({ worker: null, inline: () => createInlineTransport(() => 0) })
    await expect(fresh.client.reload(buildPoints(GRID), 8)).resolves.toMatchObject({ n: 25 })
  })

  it('CU-CLIENT-12 closes the transport on dispose and answers nothing afterwards [REQ-03]', async () => {
    const s = setup()
    await ready(s)
    void s.client.filter(openFilter())
    const p = s.client.clusters(WORLD, 5)
    s.client.dispose()
    expect(s.worker.closed).toBe(true)
    expect(s.worker.last('dispose')).toBeTruthy()
    await expect(p).resolves.toBeNull()
    await expect(s.client.clusters(WORLD, 5)).resolves.toBeNull()
  })
})
