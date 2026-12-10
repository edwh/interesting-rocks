// The user database's my_places (migration 6, new-places.md section 3.1): the store calls the place outbox uses, and the
// rules for accounts on one phone (decision I-36): written under an account, listed by it (signed out: the last one's),
// removed with the account after 90 days put aside, and emptied by the developer corner's reset.
import { beforeEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrateUserDb } from '@rocks/core/data'
import type { NewMyPlaceRow, SqlDb, UserStore } from '@rocks/core/ports'
import { openWasmDb } from './sqlWasm'
import { loadSqliteForTests } from './testing/loadSqlite'
import { openUserStore } from './user'

let db: SqlDb
let store: UserStore
beforeEach(async () => {
  db = openWasmDb(await loadSqliteForTests(), { strict: true })
  store = await openUserStore(db, 1000)
})

const row = (clientId: string, account: string | null, createdAt: number, o: Partial<NewMyPlaceRow> = {}): NewMyPlaceRow => ({
  clientId,
  account,
  state: 'queued',
  body: '{"v":1}',
  name: `Place ${clientId}`,
  layer: 'plaques',
  lat5: 5412345,
  lon5: -323456,
  createdAt,
  ...o,
})

describe('UserStore: my_places (migration 6)', () => {
  it('AU-PLACE-01 migration 6 makes my_places with the columns of new-places.md 3.1 over a database of migration 5, and the rows of earlier tables stay [REQ-23]', async () => {
    const old = openWasmDb(await loadSqliteForTests(), { strict: true })
    await migrateUserDb(old, 5, MIGRATIONS.filter((m) => m.id <= 5))
    await old.run('INSERT INTO settings(key, value) VALUES (?, ?)', ['ui.kept', 'yes'])
    const s = await openUserStore(old, 6)
    expect(await s.getSetting('ui.kept')).toBe('yes')
    const cols = (await old.all<{ name: string }>('SELECT name FROM pragma_table_info(?) LIMIT 40', ['my_places'])).map((c) => c.name)
    expect(cols).toEqual([
      'client_id', 'account', 'state', 'body', 'name', 'layer', 'lat5', 'lon5', 'server_state', 'reason', 'decided_day', 'final_name', 'final_layer', 'final_lat5', 'final_lon5',
      'on_map', 'mark_visited', 'attempts', 'next_attempt_at', 'last_error', 'created_at', 'updated_at',
    ])
    expect(await old.all('SELECT name FROM sqlite_master WHERE type = ? AND tbl_name = ? AND name NOT LIKE ? LIMIT 5', ['index', 'my_places', 'sqlite_%'])).toEqual([{ name: 'my_places_account' }])
    expect(await old.all('SELECT id, name FROM schema_migrations WHERE id = ? LIMIT 1', [6])).toEqual([{ id: 6, name: 'my_places' }])
  })

  it('AU-PLACE-01 a row is written only under an account and read back whole; defaults; update and delete [REQ-23]', async () => {
    await expect(store.insertMyPlace(row('p0', null, 1))).rejects.toThrow(/signed-in account/)
    await expect(store.insertMyPlace(row('p0', 'acctA', 1, { lat5: 54.1 }))).rejects.toThrow(/integers/)
    await store.insertMyPlace(row('p1', 'acctA', 10, { layer: null, markVisited: '2026-12-08' }))
    expect(await store.getMyPlace('p1')).toEqual({
      clientId: 'p1', account: 'acctA', state: 'queued', body: '{"v":1}', name: 'Place p1', layer: null, lat5: 5412345, lon5: -323456,
      serverState: null, reason: null, decidedDay: null, finalName: null, finalLayer: null, finalLat5: null, finalLon5: null,
      onMap: 0, markVisited: '2026-12-08', attempts: 0, nextAttemptAt: null, lastError: null, createdAt: 10, updatedAt: 10,
    })
    await store.updateMyPlace('p1', { state: 'sent', serverState: 'accepted', finalName: 'Better', finalLayer: 'artwork', finalLat5: 5412300, finalLon5: -323400, decidedDay: '2026-12-09', onMap: 1, markVisited: null, attempts: 1 }, 20)
    expect(await store.getMyPlace('p1')).toMatchObject({ state: 'sent', serverState: 'accepted', finalName: 'Better', finalLayer: 'artwork', finalLat5: 5412300, finalLon5: -323400, decidedDay: '2026-12-09', onMap: 1, markVisited: null, attempts: 1, updatedAt: 20 })
    await expect(store.updateMyPlace('p1', { clientId: 'x' } as never, 21)).rejects.toThrow(/cannot update/)
    await store.deleteMyPlace('p1')
    expect(await store.getMyPlace('p1')).toBeNull()
  })

  it('AU-PLACE-01 the next to send is the account\'s oldest queued row whose time has come; the list is newest first, by state [REQ-23]', async () => {
    await store.insertMyPlace(row('a-old', 'acctA', 10))
    await store.insertMyPlace(row('a-new', 'acctA', 20))
    await store.insertMyPlace(row('b-old', 'acctB', 5))
    await store.insertMyPlace(row('a-sent', 'acctA', 1, { state: 'sent' }))
    expect((await store.nextMyPlaceToSend('acctA', 100))!.clientId).toBe('a-old')
    await store.updateMyPlace('a-old', { nextAttemptAt: 500 }, 30)
    expect((await store.nextMyPlaceToSend('acctA', 100))!.clientId).toBe('a-new')
    expect((await store.nextMyPlaceToSend('acctA', 500))!.clientId).toBe('a-old')
    expect((await store.nextMyPlaceToSend('acctB', 100))!.clientId).toBe('b-old')
    expect(await store.nextMyPlaceToSend('acctC', 100)).toBeNull()
    expect((await store.listMyPlaces({ account: 'acctA', limit: 10 })).map((r) => r.clientId)).toEqual(['a-new', 'a-old', 'a-sent'])
    expect((await store.listMyPlaces({ account: 'acctA', states: ['sent'], limit: 10 })).map((r) => r.clientId)).toEqual(['a-sent'])
    expect(await store.listMyPlaces({ account: 'acctA', states: [], limit: 10 })).toEqual([])
    expect((await store.listMyPlaces({ limit: 10 })).map((r) => r.clientId)).toEqual(['a-new', 'a-old', 'b-old', 'a-sent'])
    await expect(store.listMyPlaces({ limit: 501 })).rejects.toThrow(RangeError)
  })

  it('AU-PLACE-06 shared phone: signed out, the list is the last account\'s; with no last account, none; another account\'s rows never show under it [REQ-23][REQ-14]', async () => {
    await store.insertMyPlace(row('a1', 'acctA', 10))
    await store.insertMyPlace(row('b1', 'acctB', 20))
    expect(await store.listMyPlaces({ account: null, limit: 10 })).toEqual([])
    await store.setSync('marks.account', 'acctB')
    expect((await store.listMyPlaces({ account: null, limit: 10 })).map((r) => r.clientId)).toEqual(['b1'])
    expect((await store.listMyPlaces({ account: 'acctA', limit: 10 })).map((r) => r.clientId)).toEqual(['a1'])
  })

  it('AU-PLACE-06 the 90-day rule: an account put aside for 90 days loses its places with its other rows; the owner\'s and younger ones stay; wipeAll empties the table [REQ-23][REQ-14]', async () => {
    const DAY = 86_400_000
    await store.insertMyPlace(row('a1', 'acctA', 10))
    await store.insertMyPlace(row('b1', 'acctB', 20))
    await store.setSync('marks.account', 'acctB')
    expect(await store.pruneAside(1000, 90 * DAY)).toBe(0)
    expect(await db.all('SELECT sync_id, since FROM accounts_aside ORDER BY sync_id LIMIT 5')).toEqual([{ sync_id: 'acctA', since: 1000 }])
    expect(await store.pruneAside(1000 + 90 * DAY - 1, 90 * DAY)).toBe(0)
    expect(await store.getMyPlace('a1')).not.toBeNull()
    expect(await store.pruneAside(1000 + 90 * DAY, 90 * DAY)).toBe(1)
    expect((await store.listMyPlaces({ limit: 10 })).map((r) => r.clientId)).toEqual(['b1'])
    await (store as unknown as { wipeAll(): Promise<void> }).wipeAll()
    expect(await store.listMyPlaces({ limit: 10 })).toEqual([])
  })
})
