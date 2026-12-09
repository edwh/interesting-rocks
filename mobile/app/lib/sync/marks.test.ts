import { beforeEach, describe, expect, it } from 'vitest'
import type { AccountInfo, SyncRequest } from '@rocks/core/api'
import { FakeClock } from '@rocks/core/ports'
import type { PlaceSnap, UserStore } from '@rocks/core/ports'
import { ServerModel } from '@rocks/core/sync/serverModel.testkit'
import { QuietLog } from '@rocks/core/sync/engine.testkit'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { DEVICE_ID_KEY, openUserStore } from '../adapters/storage/user'
import { fakeServerApi } from '../account/fake'
import { AccountMarksJob, adoptAccountRows } from './marks'

const NOW = 1796731200000
const snap = (id: string, name = id): PlaceSnap => ({ placeId: id, name, layer: 'rocks', lat5: 5100000, lon5: -100000 })
const A: AccountInfo = { email: 'a@example.com', createdDay: '2026-12-01', reviewer: false, syncId: 'acctA' }
const B: AccountInfo = { email: 'b@example.com', createdDay: '2026-12-01', reviewer: false, syncId: 'acctB' }

let clock: FakeClock
let store: UserStore
let model: ServerModel
let account: AccountInfo | null
let changed: number
let sent: SyncRequest[]

function job(): AccountMarksJob {
  return new AccountMarksJob({
    store,
    clock,
    log: new QuietLog(),
    account: () => account,
    api: fakeServerApi({
      sync: async (req) => {
        sent.push(req)
        return model.sync('this-phone', req)
      },
    }),
    onRowsChanged: () => void changed++,
  })
}

beforeEach(async () => {
  clock = new FakeClock({ nowMs: NOW })
  store = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW)
  await store.setSync(DEVICE_ID_KEY, 'this-phone')
  model = new ServerModel({ nowMs: () => clock.now() })
  account = null
  changed = 0
  sent = []
})

describe('the marks job in the app', () => {
  it('AU-SYNC-01 marks made signed out are kept, are not sent while signed out, and are all sent once signed in [REQ-09][REQ-08]', async () => {
    await store.setVisited(snap('plaques-1'), '2026-12-01', 'local', NOW - 5000)
    await store.setWishlist(snap('wd-q2'), '2026-12-02', NOW - 4000)
    expect(await job().run({ reason: 'start', online: true })).toEqual({ skipped: 'not_signed_in' })
    expect(sent).toEqual([])
    expect(await store.dirtyVisited(10)).toHaveLength(1)

    account = A
    await job().run({ reason: 'manual', online: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.items.map((i) => [i.kind, i.placeId, i.present])).toEqual([['visited', 'plaques-1', true], ['wishlist', 'wd-q2', true]])
    expect(await store.dirtyVisited(10)).toEqual([])
    expect(await store.dirtyWishlist(10)).toEqual([])
    expect(model.rows().map((r) => `${r.kind}:${r.placeId}:${r.device}`)).toEqual(['visited:plaques-1:this-phone', 'wishlist:wd-q2:this-phone'])
    expect(await store.getSync('marks.account')).toBe('acctA')
  })

  it('AU-SYNC-02 rows pulled from the account change the phone and tell the marks store once; a run that changed nothing does not [REQ-08][REQ-09]', async () => {
    model.seed({ kind: 'visited', placeId: 'caves-9', present: true, day: '2026-11-11', at: NOW - 9000, device: 'other-phone', name: 'Cave', layer: 'caves', pos: [51.1, -0.1] })
    account = A
    await job().run({ reason: 'start', online: true })
    expect(changed).toBe(1)
    expect(await store.visitedIds()).toEqual(new Set(['caves-9']))
    expect((await store.visitedPage(5, 0))[0]).toMatchObject({ writer: 'other-phone', dirty: 0, source: 'remote', snapName: 'Cave' })
    await job().run({ reason: 'tick', online: true })
    expect(changed).toBe(1)
  })

  it('AU-SYNC-03 a different account signing in sets the first account\'s synced rows aside, keeps rows not yet sent, and brings them back when the first signs in again [REQ-09][REQ-07]', async () => {
    await store.setVisited(snap('v-synced'), '2026-12-01', 'local', NOW - 9000)
    account = A
    await job().run({ reason: 'start', online: true })
    await store.setVisited(snap('v-new'), '2026-12-02', 'local', NOW - 100)

    account = B
    const modelB = new ServerModel({ nowMs: () => clock.now() })
    const forB = new AccountMarksJob({ store, clock, log: new QuietLog(), account: () => account, api: fakeServerApi({ sync: async (req) => ({ ...modelB.sync('this-phone', req), cursor: `acctB.${req.items.length}` }) }), onRowsChanged: () => void changed++ })
    changed = 0
    await forB.run({ reason: 'manual', online: true })
    expect(changed).toBe(1)
    expect(await store.visitedIds()).toEqual(new Set(['v-new']))
    expect(modelB.rows().map((r) => r.placeId)).toEqual(['v-new'])
    expect(await store.getSync('marks.account')).toBe('acctB')
    expect(await store.getSync('marks.cursor')).toBe('acctB.1')

    account = A
    await job().run({ reason: 'manual', online: true })
    // A's row is back, and B's are the ones on the shelf now
    expect(await store.visitedIds()).toEqual(new Set(['v-synced']))
    expect(await store.getSync('marks.account')).toBe('acctA')
    expect(await adoptAccountRows(store, 'acctB')).toBe(true)
    expect(await store.visitedIds()).toEqual(new Set(['v-new']))
  })

  it('AU-SYNC-04 adopting the rows of an account does nothing when they are already its own, and sets the owner when there was none [REQ-09]', async () => {
    expect(await adoptAccountRows(store, 'acctA')).toBe(false)
    expect(await store.getSync('marks.account')).toBe('acctA')
    await store.setVisited(snap('x'), '2026-12-01', 'local', 1)
    expect(await adoptAccountRows(store, 'acctA')).toBe(false)
    expect(await store.visitedIds()).toEqual(new Set(['x']))
  })

  it('AU-SYNC-05 a run that fails after rows were set aside still tells the marks store, and the error goes on to the engine [REQ-09]', async () => {
    await store.setVisited(snap('v-synced'), '2026-12-01', 'local', 1)
    await store.markVisitedPushed(['v-synced'], 1)
    await store.setSync('marks.account', 'acctA')
    account = B
    const failing = new AccountMarksJob({ store, clock, log: new QuietLog(), account: () => account, api: fakeServerApi({ sync: async () => Promise.reject(new Error('down')) }), onRowsChanged: () => void changed++ })
    await expect(failing.run({ reason: 'start', online: true })).rejects.toThrow('down')
    expect(changed).toBe(1)
    expect(await store.visitedIds()).toEqual(new Set())
  })

  it('AU-SYNC-06 the clock difference the server reported is passed on after each run [REQ-08]', async () => {
    let skew = -1
    const j = new AccountMarksJob({ store, clock, log: new QuietLog(), account: () => A, api: fakeServerApi({ sync: async (req) => ({ ...model.sync('this-phone', req), serverNowMs: NOW + 3600000 }) }), onRowsChanged: () => undefined, onSkew: (ms) => (skew = ms) })
    await j.run({ reason: 'start', online: true })
    expect(skew).toBe(3600000)
  })
})
