import { describe, expect, it } from 'vitest'
import type { AccountInfo, SyncRequest, SyncResponse } from '../api/types'
import { FakeClock } from '../ports/fakes'
import { TransportError } from '../ports/http'
import { ServerError } from '../server/error'
import { QuietLog } from './engine.testkit'
import { MemoryMarksStore } from './marks.testkit'
import { MarksJob, SYNC_KEYS } from './marksJob'
import { ServerModel } from './serverModel.testkit'

const NOW = 1796731200000
const ACCOUNT: AccountInfo = { email: 'person@example.org', createdDay: '2026-12-08', reviewer: false, syncId: 'k3v9x2ab' }
const A = 'q3JfX1eYk9sA2mTd'
const B = 'Rm4b7Wc1Hq0pLz9T'

function snap(id: string, lat = 51.5073, lon = -0.1276) {
  return { placeId: id, name: `Place ${id}`, layer: 'plaques', lat5: Math.round(lat * 1e5), lon5: Math.round(lon * 1e5) }
}

function make(o: { account?: AccountInfo | null; clockOffsetMs?: number; pageLimit?: number } = {}) {
  const clock = new FakeClock({ nowMs: NOW + (o.clockOffsetMs ?? 0) })
  const model = new ServerModel({ nowMs: () => NOW })
  const store = new MemoryMarksStore()
  const log = new QuietLog()
  const state = { account: o.account === undefined ? ACCOUNT : o.account, calls: [] as SyncRequest[], failNext: null as unknown, deviceId: A }
  const api = {
    async sync(req: SyncRequest): Promise<SyncResponse> {
      state.calls.push(JSON.parse(JSON.stringify(req)) as SyncRequest)
      if (state.failNext) {
        const e = state.failNext
        state.failNext = null
        throw e
      }
      if (req.cursor && !req.cursor.startsWith(`${model.syncId}.`)) {
        throw new ServerError({ kind: 'conflict', action: 'permanent', retryable: false, status: 409, code: 'cursor_mismatch', detail: '409' })
      }
      return model.sync(state.deviceId, { ...req, ...(o.pageLimit ? { limit: o.pageLimit } : {}) })
    },
  }
  const job = new MarksJob({ store, api, clock, account: () => state.account, log })
  return { clock, model, store, log, state, job, api }
}

describe('MarksJob', () => {
  it('CU-MARKS-01 the first sync after sign-in pushes the local rows, applies the account rows and stores the cursor [REQ-09]', async () => {
    const h = make()
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 5000)
    await h.store.setWishlist(snap('wd-q1'), '2026-12-07', NOW - 4000)
    h.model.seed({ kind: 'visited', placeId: 'wd-q7', present: true, day: '2026-12-01', at: NOW - 100000, device: B, name: 'Cross', layer: 'wikidata', pos: [52, -1] })
    await h.job.run({ reason: 'start', online: true })
    expect(h.state.calls).toHaveLength(1)
    expect(h.state.calls[0]!.items.map((i) => `${i.kind}:${i.placeId}:${i.present}`)).toEqual(['visited:plaques-1:true', 'wishlist:wd-q1:true'])
    expect(h.state.calls[0]!.cursor).toBeUndefined()
    expect(h.store.visited.get('plaques-1')).toMatchObject({ dirty: 0 })
    expect(h.store.wishlist.get('wd-q1')).toMatchObject({ dirty: 0 })
    expect(h.store.visited.get('wd-q7')).toMatchObject({ source: 'remote', dirty: 0, snapName: 'Cross', visitedOn: '2026-12-01', snapLat5: 5200000, snapLon5: -100000 })
    expect(h.store.sync.get(SYNC_KEYS.cursor)).toMatch(/^k3v9x2ab\.\d+$/)
  })

  it('CU-MARKS-02 the second run sends the stored cursor and nothing that is clean [REQ-09]', async () => {
    const h = make()
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 5000)
    await h.job.run({ reason: 'start', online: true })
    await h.job.run({ reason: 'tick', online: true })
    expect(h.state.calls[1]!.items).toEqual([])
    expect(h.state.calls[1]!.cursor).toBe(h.store.sync.get(SYNC_KEYS.cursor))
  })

  it('CU-MARKS-03 a row changed while the request was in flight stays dirty for the next run [REQ-09]', async () => {
    const h = make()
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 5000)
    h.store.onDirtyRead = () => {
      h.store.onDirtyRead = null
      void h.store.clearVisited('plaques-1', NOW) // the person unmarks it just after the batch was read
    }
    await h.job.run({ reason: 'start', online: true })
    expect(h.store.visited.get('plaques-1')).toMatchObject({ removed: 1, dirty: 1 })
    await h.job.run({ reason: 'tick', online: true })
    expect(h.state.calls[1]!.items).toEqual([{ kind: 'visited', placeId: 'plaques-1', present: false, at: NOW }])
    expect(h.store.visited.has('plaques-1')).toBe(false) // a clean tombstone is deleted
  })

  it('CU-MARKS-04 a row that loses is replaced by the winner that comes back, and is no longer dirty [REQ-09]', async () => {
    const h = make()
    h.model.seed({ kind: 'visited', placeId: 'plaques-1', present: false, at: NOW - 1000, device: B })
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 9000)
    await h.job.run({ reason: 'start', online: true })
    expect(h.store.visited.get('plaques-1')).toMatchObject({ removed: 1, dirty: 0, updatedAt: NOW - 1000 })
  })

  it('CU-MARKS-05 a rejected row is dropped from the queue and logged, not retried for ever [REQ-09]', async () => {
    const h = make()
    await h.store.setVisited(snap('plaques-1', 40.0, -1.0), '2026-12-07', 'local', NOW - 5000) // outside the box
    await h.job.run({ reason: 'start', online: true })
    expect(h.store.visited.get('plaques-1')).toMatchObject({ dirty: 0 })
    expect(h.log.lines.some((l) => l.includes('rejected') && l.includes('bad_pos'))).toBe(true)
    await h.job.run({ reason: 'tick', online: true })
    expect(h.state.calls[1]!.items).toEqual([])
  })

  it('CU-MARKS-17 a removal turned away because the phone clock is a day ahead is kept and sent again with the server time [REQ-09]', async () => {
    const h = make({ clockOffsetMs: 2 * 86400000 })
    h.model.seed({ kind: 'visited', placeId: 'plaques-1', present: true, day: '2026-12-01', at: NOW - 100000, device: A, name: 'Place plaques-1', layer: 'plaques', pos: [51.5073, -0.1276] })
    await h.store.setVisited(snap('plaques-1'), '2026-12-01', 'remote', NOW - 100000)
    await h.store.markVisitedPushed(['plaques-1'], NOW)
    await h.store.clearVisited('plaques-1', h.clock.now()) // stamped with the phone clock, two days ahead
    await h.job.run({ reason: 'start', online: true })
    // the first try is turned away (at_in_future); the row is stamped again with the corrected time and goes at once
    expect(h.state.calls[0]!.items[0]).toMatchObject({ placeId: 'plaques-1', present: false, at: NOW + 2 * 86400000 })
    expect(h.state.calls[1]!.items[0]).toMatchObject({ placeId: 'plaques-1', present: false })
    expect(h.state.calls[1]!.items[0]!.at).toBeLessThanOrEqual(NOW + 60000)
    expect(h.store.visited.has('plaques-1')).toBe(false)
    expect(h.model.rows().find((r) => r.placeId === 'plaques-1')).toMatchObject({ present: false })
  })

  it('CU-MARKS-18 a row turned away for a reason a new time cannot mend is still dropped, and does not loop [REQ-09]', async () => {
    const h = make({ clockOffsetMs: 2 * 86400000 })
    await h.store.setVisited(snap('plaques-1', 40.0, -1.0), '2026-12-07', 'local', h.clock.now()) // outside the box as well
    await h.job.run({ reason: 'start', online: true })
    expect(h.state.calls.length).toBeLessThanOrEqual(3)
    expect(h.store.visited.get('plaques-1')).toMatchObject({ dirty: 0 })
  })

  it('CU-MARKS-06 more than one page of changes is fetched until done, the cursor kept after each applied page [REQ-09]', async () => {
    const h = make({ pageLimit: 2 })
    for (let i = 1; i <= 5; i++) h.model.seed({ kind: 'visited', placeId: `p-${i}`, present: true, day: '2026-12-01', at: NOW - 1000 * i, device: B, name: `P${i}`, layer: 'plaques', pos: [51.5, -1] })
    await h.job.run({ reason: 'start', online: true })
    expect(h.state.calls).toHaveLength(3)
    expect(h.state.calls.slice(1).every((c) => c.items.length === 0)).toBe(true)
    expect(h.store.visited.size).toBe(5)
  })

  it('CU-MARKS-07 a failure on a later page keeps the earlier pages and their cursor [REQ-09]', async () => {
    const h = make({ pageLimit: 2 })
    for (let i = 1; i <= 5; i++) h.model.seed({ kind: 'visited', placeId: `p-${i}`, present: true, day: '2026-12-01', at: NOW - 1000 * i, device: B, name: `P${i}`, layer: 'plaques', pos: [51.5, -1] })
    const real = h.api.sync
    let n = 0
    h.api.sync = async (req) => {
      if (++n === 2) throw new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: 'x' })
      return real(req)
    }
    await expect(h.job.run({ reason: 'start', online: true })).rejects.toBeInstanceOf(ServerError)
    expect(h.store.visited.size).toBe(2)
    const cursor = h.store.sync.get(SYNC_KEYS.cursor)!
    expect(cursor.startsWith('k3v9x2ab.')).toBe(true)
    h.api.sync = real
    await h.job.run({ reason: 'retry', online: true })
    expect(h.store.visited.size).toBe(5)
    expect(h.state.calls[1]!.cursor).toBe(cursor)
    expect(h.state.calls).toHaveLength(3)
  })

  it('CU-MARKS-08 a cursor that belongs to another account is not sent: the pull starts again and local rows stay [REQ-09]', async () => {
    const h = make()
    await h.store.setSync(SYNC_KEYS.cursor, 'zzzzzzzz.99')
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 5000)
    await h.job.run({ reason: 'start', online: true })
    expect(h.state.calls[0]!.cursor).toBeUndefined()
    expect(h.store.visited.get('plaques-1')).toBeDefined()
  })

  it('CU-MARKS-09 a 409 cursor_mismatch from the server clears the cursor and pulls everything at once [REQ-09]', async () => {
    const h = make()
    await h.job.run({ reason: 'start', online: true })
    h.state.failNext = new ServerError({ kind: 'conflict', action: 'permanent', retryable: false, status: 409, code: 'cursor_mismatch', detail: '409' })
    await h.job.run({ reason: 'tick', online: true })
    const last = h.state.calls[h.state.calls.length - 1]!
    expect(last.cursor).toBeUndefined()
    expect(h.store.sync.get(SYNC_KEYS.cursor)).toMatch(/^k3v9x2ab\./)
  })

  it('CU-MARKS-10 more than 200 changed rows go in batches until none are left [REQ-09]', async () => {
    const h = make()
    for (let i = 0; i < 450; i++) await h.store.setVisited(snap(`p-${i}`, 51.5, -1), '2026-12-07', 'local', NOW - 100000 + i)
    await h.job.run({ reason: 'start', online: true })
    expect([...h.store.visited.values()].filter((r) => r.dirty === 1)).toHaveLength(0)
    expect(h.state.calls.map((c) => c.items.length).filter((n) => n > 0)).toEqual([200, 200, 50])
    expect(h.state.calls.every((c) => c.items.length <= 500)).toBe(true)
  })

  it('CU-MARKS-11 the phone clock is compared with the server clock: over 5 minutes off is remembered, else not [REQ-09]', async () => {
    const off = make({ clockOffsetMs: -10 * 60000 })
    await off.job.run({ reason: 'start', online: true })
    expect(off.store.sync.get(SYNC_KEYS.skew)).toBe(String(10 * 60000))
    const fine = make({ clockOffsetMs: 4 * 60000 })
    await fine.job.run({ reason: 'start', online: true })
    expect(fine.store.sync.get(SYNC_KEYS.skew)).toBe('0')
  })

  it('CU-MARKS-12 a full account is a permanent failure and the rows stay dirty [REQ-09]', async () => {
    const h = make()
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 5000)
    h.state.failNext = new ServerError({ kind: 'conflict', action: 'permanent', retryable: false, status: 409, code: 'sync_full', detail: '409' })
    await expect(h.job.run({ reason: 'start', online: true })).rejects.toMatchObject({ code: 'sync_full' })
    expect(h.store.visited.get('plaques-1')).toMatchObject({ dirty: 1 })
  })

  it('CU-MARKS-13 signed out: the job does nothing and says so [REQ-09]', async () => {
    const h = make({ account: null })
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 5000)
    const r = await h.job.run({ reason: 'start', online: true })
    expect(r).toEqual({ skipped: 'not_signed_in' })
    expect(h.state.calls).toHaveLength(0)
    expect(await h.job.hasWork()).toBe(false)
  })

  it('CU-MARKS-14 hasWork is true while any row is dirty [REQ-09]', async () => {
    const h = make()
    expect(await h.job.hasWork()).toBe(false)
    await h.store.setWishlist(snap('wd-q1'), '2026-12-07', NOW)
    expect(await h.job.hasWork()).toBe(true)
  })

  it('CU-MARKS-15 a network failure leaves every row dirty and the cursor as it was [REQ-05][REQ-09]', async () => {
    const h = make()
    await h.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 5000)
    h.state.failNext = new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: new TransportError('timeout', 'x').message })
    await expect(h.job.run({ reason: 'start', online: true })).rejects.toBeInstanceOf(ServerError)
    expect(h.store.visited.get('plaques-1')).toMatchObject({ dirty: 1 })
    expect(h.store.sync.get(SYNC_KEYS.cursor)).toBeUndefined()
  })

  it('CU-MARKS-16 two phones through the model end with the same marks [REQ-09]', async () => {
    const a = make()
    const model = a.model
    const bStore = new MemoryMarksStore()
    const bState = { calls: 0 }
    const bJob = new MarksJob({
      store: bStore,
      clock: new FakeClock({ nowMs: NOW }),
      account: () => ACCOUNT,
      log: new QuietLog(),
      api: {
        async sync(req) {
          bState.calls++
          return model.sync(B, req)
        },
      },
    })
    await a.store.setVisited(snap('plaques-1'), '2026-12-07', 'local', NOW - 60000)
    await bStore.setWishlist(snap('wd-q1'), '2026-12-07', NOW - 50000)
    await a.job.run({ reason: 'start', online: true })
    await bJob.run({ reason: 'start', online: true })
    await a.job.run({ reason: 'tick', online: true })
    expect([...a.store.visited.keys()].sort()).toEqual(['plaques-1'])
    expect([...bStore.visited.keys()].sort()).toEqual(['plaques-1'])
    expect([...a.store.wishlist.keys()]).toEqual(['wd-q1'])
    expect([...bStore.wishlist.keys()]).toEqual(['wd-q1'])
  })
})
