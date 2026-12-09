import { describe, expect, it } from 'vitest'
import type { CommunityStatus } from '../api/types'
import { FakeClock } from '../ports/fakes'
import { ServerError } from '../server/error'
import { QuietLog } from './engine.testkit'
import { COMMUNITY_KEYS, CommunityJob, CommunityStatusCache, MIN_REFRESH_GAP_MS, STATUS_MAX_ROWS } from './communityJob'
import { FakeStatusServer, MemoryStatusStore } from './communityJob.testkit'

const NOW = 1796731200000
const MIN = 60000
const found = (id: string, n = 1, last = '2026-11-12'): CommunityStatus => ({ id, found: { n, last }, day: '2026-12-01' })

function make(o: { watched?: string[] } = {}) {
  const clock = new FakeClock({ nowMs: NOW })
  const store = new MemoryStatusStore()
  const server = new FakeStatusServer()
  const log = new QuietLog()
  const watched = { ids: o.watched ?? [] }
  const cache = new CommunityStatusCache({ store, api: server, clock, log })
  const job = new CommunityJob({ cache, watched: () => watched.ids })
  return { clock, store, server, log, watched, cache, job }
}

describe('CommunityStatusCache: the community status kept on the phone', () => {
  it('CU-COMMUNITY-01 asking for a place stores the answer with the time, and the cache gives it back [REQ-08]', async () => {
    const h = make()
    h.server.set(found('plaques-1', 3))
    await h.cache.refresh(['plaques-1'])
    expect(await h.cache.cached('plaques-1')).toEqual({ status: { id: 'plaques-1', found: { n: 3, last: '2026-11-12' }, day: '2026-12-01' }, fetchedAt: NOW })
  })

  it('CU-COMMUNITY-02 a place the server has no record for is cached as "nothing yet", not as unknown [REQ-08]', async () => {
    const h = make()
    await h.cache.refresh(['quiet-1'])
    const c = await h.cache.cached('quiet-1')
    expect(c).not.toBeNull()
    expect(c?.fetchedAt).toBe(NOW)
    expect(c?.status).toEqual({ id: 'quiet-1' })
  })

  it('CU-COMMUNITY-03 a place never asked about is unknown (null), so a card with no connection can say so [REQ-08]', async () => {
    const h = make()
    expect(await h.cache.cached('never-1')).toBeNull()
  })

  it('CU-COMMUNITY-04 a place is not asked again within ten minutes, and is after ten [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1'))
    await h.cache.refresh(['p-1'])
    h.clock.advance(MIN_REFRESH_GAP_MS - 1)
    await h.cache.refresh(['p-1'])
    expect(h.server.statusCalls).toHaveLength(1)
    h.clock.advance(1)
    await h.cache.refresh(['p-1'])
    expect(h.server.statusCalls).toHaveLength(2)
  })

  it('CU-COMMUNITY-05 force asks again at once; only the places that are due are asked [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1'))
    await h.cache.refresh(['p-1'])
    await h.cache.refresh(['p-1', 'p-2'])
    expect(h.server.statusCalls[1]).toEqual(['p-2'])
    await h.cache.refresh(['p-1'], { force: true })
    expect(h.server.statusCalls[2]).toEqual(['p-1'])
  })

  it('CU-COMMUNITY-06 more than a hundred places are asked in chunks of a hundred [REQ-08]', async () => {
    const h = make()
    const ids = Array.from({ length: 230 }, (_, i) => `p-${i}`)
    await h.cache.refresh(ids)
    expect(h.server.statusCalls.map((c) => c.length)).toEqual([100, 100, 30])
  })

  it('CU-COMMUNITY-07 an answer is never stored for a place that was not asked about [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1'))
    h.server.set(found('p-2'))
    await h.cache.refresh(['p-1'])
    expect(await h.cache.cached('p-2')).toBeNull()
  })

  it('CU-COMMUNITY-08 the cache is kept to its row limit, oldest answers dropped [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1'))
    await h.cache.refresh(['p-1'])
    expect(h.store.prunedTo).toBe(STATUS_MAX_ROWS)
  })

  it('CU-COMMUNITY-09 a server failure leaves the cache as it was and is thrown for the engine, with nothing half written [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1', 1))
    await h.cache.refresh(['p-1'])
    h.clock.advance(MIN_REFRESH_GAP_MS)
    h.server.set(found('p-1', 2))
    h.server.failNext = new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: 'x' })
    await expect(h.cache.refresh(['p-1'])).rejects.toBeInstanceOf(ServerError)
    expect((await h.cache.cached('p-1'))?.status?.found?.n).toBe(1)
  })

  it('CU-COMMUNITY-10 a body on the phone that cannot be read is treated as unknown, not as an error [REQ-08]', async () => {
    const h = make()
    await h.store.putStatus([{ placeId: 'p-1', body: '{not json', fetchedAt: NOW }])
    expect(await h.cache.cached('p-1')).toBeNull()
  })

  it('CU-COMMUNITY-11 a record with something the app does not know is stored without it (what is public stays what the app understands) [REQ-08]', async () => {
    const h = make()
    h.server.records.set('p-1', { id: 'p-1', found: { n: 1, last: '2026-11-12' }, who: 'someone', email: 'a@b.c' } as unknown as CommunityStatus)
    await h.cache.refresh(['p-1'])
    expect(h.store.rows.get('p-1')?.body).toBe('{"id":"p-1","found":{"n":1,"last":"2026-11-12"}}')
  })
})

describe('CommunityStatusCache: the changes since the cursor', () => {
  it('CU-COMMUNITY-20 the first answer sets the cursor, so later runs read only what changed [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1'))
    await h.cache.refresh(['p-1'])
    expect(h.store.sync.get(COMMUNITY_KEYS.cursor)).toBe('1')
  })

  it('CU-COMMUNITY-21 a change to a place on the phone updates it; a change to a place not on the phone is not stored [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1', 1))
    await h.cache.refresh(['p-1'])
    h.clock.advance(30 * MIN)
    h.server.set(found('p-1', 2, '2026-12-05'))
    h.server.set(found('far-away', 9))
    await h.cache.followChanges()
    expect((await h.cache.cached('p-1'))?.status?.found).toEqual({ n: 2, last: '2026-12-05' })
    expect((await h.cache.cached('p-1'))?.fetchedAt).toBe(NOW + 30 * MIN)
    expect(await h.cache.cached('far-away')).toBeNull()
    expect(h.store.sync.get(COMMUNITY_KEYS.cursor)).toBe('3')
  })

  it('CU-COMMUNITY-22 a place that lost its last report is cached as "nothing yet" [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1', 1))
    await h.cache.refresh(['p-1'])
    h.server.remove('p-1')
    await h.cache.followChanges()
    expect((await h.cache.cached('p-1'))?.status).toEqual({ id: 'p-1' })
  })

  it('CU-COMMUNITY-23 a long feed is read page by page until there is no more, and the cursor moves after each page [REQ-08]', async () => {
    const h = make()
    for (let i = 0; i < 5; i++) h.server.set(found(`p-${i}`))
    await h.cache.refresh(['p-0', 'p-1', 'p-2', 'p-3', 'p-4'])
    for (let i = 0; i < 5; i++) h.server.set(found(`p-${i}`, 2))
    h.server.pageSize = 2
    await h.cache.followChanges()
    expect(h.server.changeCalls).toEqual(['5', '7', '9'])
    for (let i = 0; i < 5; i++) expect((await h.cache.cached(`p-${i}`))?.status?.found?.n).toBe(2)
    expect(h.store.sync.get(COMMUNITY_KEYS.cursor)).toBe('10')
  })

  it('CU-COMMUNITY-24 with no cursor there is nothing to follow and nothing is asked [REQ-08]', async () => {
    const h = make()
    await h.cache.followChanges()
    expect(h.server.changeCalls).toEqual([])
  })

  it('CU-COMMUNITY-25 a cursor the server does not know (a restored backup) is dropped and the places on the phone are asked again [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1', 1))
    await h.cache.refresh(['p-1'])
    h.store.sync.set(COMMUNITY_KEYS.cursor, '999')
    h.server.set(found('p-1', 4))
    await h.cache.followChanges(['p-1'])
    expect(h.store.sync.get(COMMUNITY_KEYS.cursor)).toBe('2')
    expect((await h.cache.cached('p-1'))?.status?.found?.n).toBe(4)
  })

  it('CU-COMMUNITY-26 a cursor older than 300 days is dropped before it is used: the server keeps removal markers for 400 [REQ-08]', async () => {
    const h = make()
    h.server.set(found('p-1', 1))
    await h.cache.refresh(['p-1'])
    h.clock.advance(301 * 86400000)
    h.server.set(found('p-1', 3))
    await h.cache.followChanges(['p-1'])
    expect(h.server.changeCalls).toEqual([])
    expect((await h.cache.cached('p-1'))?.status?.found?.n).toBe(3)
  })
})

describe('CommunityJob: the sync job', () => {
  it('CU-COMMUNITY-30 it needs the network but not a sign-in: the status is public to every device [REQ-08]', () => {
    const h = make()
    expect(h.job).toMatchObject({ name: 'community', needsNetwork: true, needsSignIn: false })
  })

  it('CU-COMMUNITY-31 it asks for the places the person looks at, then follows the changes [REQ-08]', async () => {
    const h = make({ watched: ['p-1', 'p-2'] })
    h.server.set(found('p-1'))
    await h.job.run({ reason: 'start', online: true })
    expect(h.server.statusCalls).toEqual([['p-1', 'p-2']])
    expect(h.server.changeCalls).toEqual(['1'])
  })

  it('CU-COMMUNITY-32 with nothing watched it asks for nothing [REQ-08]', async () => {
    const h = make()
    await h.job.run({ reason: 'start', online: true })
    expect(h.server.statusCalls).toEqual([])
  })

  it('CU-COMMUNITY-33 a place asked about a few minutes ago is not asked again on the next run [REQ-08]', async () => {
    const h = make({ watched: ['p-1'] })
    h.server.set(found('p-1'))
    await h.job.run({ reason: 'start', online: true })
    h.clock.advance(2 * MIN)
    await h.job.run({ reason: 'tick', online: true })
    expect(h.server.statusCalls).toHaveLength(1)
  })

  it('CU-COMMUNITY-34 a manual run asks again at once [REQ-08]', async () => {
    const h = make({ watched: ['p-1'] })
    h.server.set(found('p-1'))
    await h.job.run({ reason: 'start', online: true })
    await h.job.run({ reason: 'manual', online: true })
    expect(h.server.statusCalls).toHaveLength(2)
  })

  it('CU-COMMUNITY-35 a server failure is thrown so the engine decides about retrying [REQ-08]', async () => {
    const h = make({ watched: ['p-1'] })
    h.server.failNext = new ServerError({ kind: 'server', action: 'backoff', retryable: true, status: 500, detail: 'x' })
    await expect(h.job.run({ reason: 'start', online: true })).rejects.toBeInstanceOf(ServerError)
  })

  it('CU-COMMUNITY-36 hasWork is true only when a watched place is due [REQ-08]', async () => {
    const h = make({ watched: ['p-1'] })
    h.server.set(found('p-1'))
    expect(await h.job.hasWork()).toBe(true)
    await h.job.run({ reason: 'start', online: true })
    expect(await h.job.hasWork()).toBe(false)
    h.clock.advance(MIN_REFRESH_GAP_MS)
    expect(await h.job.hasWork()).toBe(true)
  })
})
