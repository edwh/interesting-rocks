import { beforeEach, describe, expect, it } from 'vitest'
import type { AccountInfo, SyncRequest } from '@rocks/core/api'
import { FakeClock } from '@rocks/core/ports'
import type { PlaceSnap, UserStore } from '@rocks/core/ports'
import { ServerModel } from '@rocks/core/sync/serverModel.testkit'
import { QuietLog } from '@rocks/core/sync/engine.testkit'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { DEVICE_ID_KEY, openUserStore } from '../adapters/storage/user'
import { UserDb021 } from '../adapters/storage/testing/user021'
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

  it('AU-SYNC-03 a different account signing in sets every row of the first account aside, sent or not, sends none of them to the second, and brings them all back when the first signs in again [REQ-09][REQ-07][REQ-14]', async () => {
    await store.setVisited(snap('v-synced'), '2026-12-01', 'local', NOW - 9000)
    account = A
    await job().run({ reason: 'start', online: true })
    // made by A, not yet sent (offline), before A signs out
    await store.setVisited(snap('v-new'), '2026-12-02', 'local', NOW - 100)

    account = B
    const modelB = new ServerModel({ nowMs: () => clock.now() })
    const forB = new AccountMarksJob({ store, clock, log: new QuietLog(), account: () => account, api: fakeServerApi({ sync: async (req) => ({ ...modelB.sync('this-phone', req), cursor: `acctB.${req.items.length}` }) }), onRowsChanged: () => void changed++ })
    changed = 0
    await forB.run({ reason: 'manual', online: true })
    expect(changed).toBe(1)
    expect(await store.visitedIds()).toEqual(new Set())
    expect(modelB.rows()).toEqual([])
    expect(await store.getSync('marks.account')).toBe('acctB')
    expect(await store.getSync('marks.cursor')).toBe('acctB.0')

    account = A
    await job().run({ reason: 'manual', online: true })
    // A's rows are back, and the one not yet sent has gone to A's account now
    expect(await store.visitedIds()).toEqual(new Set(['v-synced', 'v-new']))
    expect(model.rows().map((r) => r.placeId).sort()).toEqual(['v-new', 'v-synced'])
    expect(await store.getSync('marks.account')).toBe('acctA')
    expect(await adoptAccountRows(store, 'acctB', NOW)).toBe(true)
    expect(await store.visitedIds()).toEqual(new Set())
  })

  it('AU-SYNC-04 adopting the rows of an account does nothing when they are already its own, and sets the owner when there was none [REQ-09]', async () => {
    expect(await adoptAccountRows(store, 'acctA', NOW)).toBe(false)
    expect(await store.getSync('marks.account')).toBe('acctA')
    await store.setVisited(snap('x'), '2026-12-01', 'local', 1)
    expect(await adoptAccountRows(store, 'acctA', NOW)).toBe(false)
    expect(await store.visitedIds()).toEqual(new Set(['x']))
  })

  it('AU-SYNC-07 a removal made under one account never reaches another account and never deletes its mark; it reaches its own account later [REQ-09][REQ-07]', async () => {
    // B marked the Angel on B's own phone
    const modelB = new ServerModel({ nowMs: () => clock.now() })
    modelB.seed({ kind: 'visited', placeId: 'angel', present: true, day: '2026-11-11', at: NOW - 90000, device: 'b-phone', name: 'Angel', layer: 'rocks', pos: [54.9, -1.6] })
    // On the shared phone A marks the Angel (sent), then offline marks the Kelpies and removes the Angel
    account = A
    await store.setVisited(snap('angel'), '2026-12-01', 'local', NOW - 9000)
    await job().run({ reason: 'start', online: true })
    await store.setVisited(snap('kelpies'), '2026-12-02', 'local', NOW - 200)
    await store.clearVisited('angel', NOW - 100)

    account = B
    const forB = new AccountMarksJob({ store, clock, log: new QuietLog(), account: () => account, api: fakeServerApi({ sync: async (req) => modelB.sync('this-phone', req) }), onRowsChanged: () => undefined })
    await forB.run({ reason: 'manual', online: true })
    expect(modelB.rows().map((r) => `${r.placeId}:${r.present}`)).toEqual(['angel:true'])
    expect(await store.visitedIds()).toEqual(new Set(['angel']))

    account = A
    await job().run({ reason: 'manual', online: true })
    expect(model.rows().map((r) => `${r.placeId}:${r.present}`).sort()).toEqual(['angel:false', 'kelpies:true'])
    expect(modelB.rows().map((r) => `${r.placeId}:${r.present}`)).toEqual(['angel:true'])
    expect(await store.visitedIds()).toEqual(new Set(['kelpies']))
  })

  it('AU-SYNC-08 what was kept for an account that has not signed in here for 90 days goes; younger shelves and the owner\'s rows stay [REQ-14][REQ-09]', async () => {
    const pushed = (): string[] => sent.flatMap((r) => r.items.map((i) => i.placeId))
    account = A
    await job().run({ reason: 'start', online: true })
    await store.setVisited(snap('a-unsent'), '2026-12-02', 'local', NOW - 100)
    account = B
    await job().run({ reason: 'manual', online: true })
    // 89 days on, B's runs have tidied nothing of A's: A signs in and the mark goes to A
    clock.advance(89 * 86_400_000)
    await job().run({ reason: 'tick', online: true })
    account = A
    sent = []
    await job().run({ reason: 'manual', online: true })
    expect(pushed()).toContain('a-unsent')
    // A makes another mark and does not come back for 90 days
    await store.setVisited(snap('a-later'), '2026-12-03', 'local', clock.now())
    account = B
    await job().run({ reason: 'manual', online: true })
    clock.advance(90 * 86_400_000)
    await job().run({ reason: 'tick', online: true })
    account = A
    sent = []
    await job().run({ reason: 'manual', online: true })
    expect(pushed()).not.toContain('a-later')
    expect(await store.visitedIds()).not.toContain('a-later')
  })
})

describe('the marks job in the app: rows from before each mark had an account (migration 3)', () => {
  async function phoneOf021(): Promise<UserDb021> {
    const old = await UserDb021.open(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW - 99000)
    await old.setSync(DEVICE_ID_KEY, 'this-phone')
    await old.setVisited(snap('synced'), '2026-12-01', 'local', NOW - 9000)
    await old.setVisited(snap('removed'), '2026-12-01', 'local', NOW - 9000)
    await old.markVisitedPushed(['synced', 'removed'], NOW - 9000)
    await old.setSync('marks.account', 'acctA')
    await old.setVisited(snap('unsent'), '2026-12-02', 'local', NOW - 200)
    await old.clearVisited('removed', NOW - 100)
    return old
  }

  it('AU-SYNC-09 on a phone signed out when the update came, marks not yet sent join the next account to sign in; synced marks and removals stay the last account\'s [REQ-09][REQ-05]', async () => {
    const old = await phoneOf021()
    await old.setSession(null, 'acctA')
    store = await openUserStore(old.db, NOW)
    account = B
    await job().run({ reason: 'start', online: true })
    expect(sent.at(-1)!.items.map((i) => `${i.placeId}:${i.present}`)).toEqual(['unsent:true'])
    expect(await store.visitedIds()).toEqual(new Set(['unsent']))
    account = A
    await job().run({ reason: 'manual', online: true })
    expect(sent.at(-1)!.items.map((i) => `${i.placeId}:${i.present}`).sort()).toEqual(['removed:false', 'synced:true'])
  })

  it('AU-SYNC-10 on a phone signed in when the update came, every mark and removal is that account\'s, and none reaches the next account [REQ-09][REQ-05]', async () => {
    const old = await phoneOf021()
    await old.setSession({ email: A.email, syncId: A.syncId }, 'acctA')
    store = await openUserStore(old.db, NOW)
    account = A
    await job().run({ reason: 'start', online: true })
    expect(sent.at(-1)!.items.map((i) => `${i.placeId}:${i.present}`).sort()).toEqual(['removed:false', 'unsent:true'])
    account = B
    const modelB = new ServerModel({ nowMs: () => clock.now() })
    const forB = new AccountMarksJob({ store, clock, log: new QuietLog(), account: () => account, api: fakeServerApi({ sync: async (req) => modelB.sync('this-phone', req) }), onRowsChanged: () => undefined })
    await forB.run({ reason: 'manual', online: true })
    expect(modelB.rows()).toEqual([])
    expect(await store.visitedIds()).toEqual(new Set())
  })
})

describe('the marks job in the app: a failed run and the clock', () => {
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
