// A visit marked on a notification belongs to the account that was signed in when the button was tapped (decision I-36):
// the plugin records that account with the outbox row, and the page writes the visit for that account only, while that
// same account is signed in; otherwise the row waits in the outbox. Real user database (sqlite-wasm), real drain.
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { SqlDb, UserStore } from '@rocks/core/ports'
import { FakeAlerts } from '../adapters/alerts/fake'
import { FakeLog } from '../adapters/log/fake'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { OWNER_KEY, adoptAccountRows } from '../sync/marks'
import { drainOutbox } from './handover'
import { createVisitedApplier } from './outbox'

const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
const snapshot = (name: string) => ({ name, layerKey: 'rocks', lat5: 5100000, lon5: -100000 })

let db: SqlDb
let user: UserStore
let alerts: FakeAlerts
let log: FakeLog
let signedIn: string | null

const visits = async () => db.all<{ place_id: string; account: string | null; source: string }>('SELECT place_id, account, source FROM visited ORDER BY place_id LIMIT 20')
const drain = () =>
  drainOutbox({
    alerts,
    log,
    applyVisited: createVisitedApplier({ user, place: async () => null, clock: new FakeClock({ nowMs: NOON }), log, account: () => signedIn }),
  })

beforeEach(async () => {
  db = openWasmDb(await loadSqliteForTests(), { strict: true })
  user = await openUserStore(db, NOON)
  alerts = new FakeAlerts().setAvailable(true)
  log = new FakeLog()
  signedIn = null
})

describe('a notification visit belongs to the account signed in when it was tapped (I-36)', () => {
  it('AU-ALERT-48c a row is written for its own account only while that account is signed in, waits under another account or none, and a row from a plugin before the rule goes to the account signed in [REQ-12][REQ-09]', async () => {
    await user.setSync(OWNER_KEY, 'acct-a')
    alerts.addOutboxRow({ placeId: 'p1', atMs: NOON, account: 'acct-a', snapshot: snapshot('One') })
    alerts.addOutboxRow({ placeId: 'p2', atMs: NOON, account: 'acct-b', snapshot: snapshot('Two') })
    alerts.addOutboxRow({ placeId: 'p3', atMs: NOON, snapshot: snapshot('Three') }) // 0.2.1's plugin records no account

    // Nobody signed in: nothing is written and nothing acknowledged.
    expect(await drain()).toBe(0)
    expect(await visits()).toEqual([])
    expect(alerts.outbox).toHaveLength(3)

    signedIn = 'acct-a'
    expect(await drain()).toBe(2)
    expect(alerts.acked.outbox).toEqual(['row-1', 'row-3'])
    expect(await visits()).toEqual([
      { place_id: 'p1', account: 'acct-a', source: 'notification' },
      { place_id: 'p3', account: 'acct-a', source: 'notification' },
    ])
    // B's visit waits in the outbox, untouched, and is never written under A.
    expect(alerts.outbox.map((r) => r.id)).toEqual(['row-2'])
    expect(await drain()).toBe(0)

    // B signs in on this phone: A's marks are put aside for A, and B's visit is written for B.
    signedIn = 'acct-b'
    await adoptAccountRows(user, 'acct-b', NOON)
    expect(await drain()).toBe(1)
    expect(alerts.outbox).toEqual([])
    expect(await visits()).toEqual([{ place_id: 'p2', account: 'acct-b', source: 'notification' }])
    expect([...(await user.visitedIds())]).toEqual(['p2'])

    // A comes back: A's two visits come back with A, B's goes aside for B.
    signedIn = 'acct-a'
    await adoptAccountRows(user, 'acct-a', NOON)
    expect([...(await user.visitedIds())].sort()).toEqual(['p1', 'p3'])
  })

  it('AU-ALERT-48d in the moment after a change of account, before the phone has put the last account\'s marks aside, the visit waits; once they are aside it is written for the account that tapped it, even on a place the last account had visited, and that account never sees it [REQ-12][REQ-09]', async () => {
    await user.setSync(OWNER_KEY, 'acct-b')
    await user.setVisited({ placeId: 'p1', name: 'One', layer: 'rocks', lat5: 1, lon5: 2 }, '2026-12-01', 'local', NOON - 5000)
    signedIn = 'acct-a'
    alerts.addOutboxRow({ placeId: 'p1', atMs: NOON, account: 'acct-a', snapshot: snapshot('One') })
    expect(await drain()).toBe(0)
    expect(alerts.outbox).toHaveLength(1)
    expect(await visits()).toEqual([{ place_id: 'p1', account: 'acct-b', source: 'local' }])
    await adoptAccountRows(user, 'acct-a', NOON)
    expect(await drain()).toBe(1)
    expect(await visits()).toEqual([{ place_id: 'p1', account: 'acct-a', source: 'notification' }])
    expect((await user.dirtyVisited(10)).map((r) => r.placeId)).toEqual(['p1'])
    // B signing in again gets B's own mark back (made on 1 December, by hand), never A's visit.
    await adoptAccountRows(user, 'acct-b', NOON)
    expect(await visits()).toEqual([{ place_id: 'p1', account: 'acct-b', source: 'local' }])
  })

  it('AU-ALERT-48e on a phone that holds nobody\'s marks yet (the first sign-in, before the adoption), the visit is written for the account that tapped it at once and stays that account\'s [REQ-12][REQ-09]', async () => {
    signedIn = 'acct-a'
    alerts.addOutboxRow({ placeId: 'p1', atMs: NOON, account: 'acct-a', snapshot: snapshot('One') })
    expect(await drain()).toBe(1)
    expect(await visits()).toEqual([{ place_id: 'p1', account: 'acct-a', source: 'notification' }])
    await adoptAccountRows(user, 'acct-a', NOON)
    expect(await visits()).toEqual([{ place_id: 'p1', account: 'acct-a', source: 'notification' }])
  })
})
