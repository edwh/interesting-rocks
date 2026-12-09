// The user database as accounts need it (milestone 4): migration 2 (a writer on every mark, the place for one account's
// rows to be set aside), the exact tie-break on equal milliseconds, and what happens to the marks when a different
// account signs in or the account is deleted (api.md 17, data.md 6.3 and open issue 4).
import { beforeEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrateUserDb } from '@rocks/core/data'
import type { PlaceSnap, SqlDb, SqlTx, UserStore, VisitedRow, WishRow } from '@rocks/core/ports'
import { openWasmDb } from './sqlWasm'
import { loadSqliteForTests } from './testing/loadSqlite'
import { DEVICE_ID_KEY, openUserStore } from './user'

const snap = (id: string, name = id): PlaceSnap => ({ placeId: id, name, layer: 'rocks', lat5: 5100000, lon5: -100000 })
const remoteV = (placeId: string, updatedAt: number, writer?: string): VisitedRow => ({
  placeId, visitedOn: '2026-10-01', snapName: 'Remote', snapLayer: 'caves', snapLat5: 5, snapLon5: 6, source: 'remote', updatedAt, removed: 0, dirty: 0, ...(writer !== undefined ? { writer } : {}),
})

let db: SqlDb
let store: UserStore
beforeEach(async () => {
  db = openWasmDb(await loadSqliteForTests(), { strict: true })
  store = await openUserStore(db, 1000)
})

describe('UserStore: migration 2, writers and set-aside rows', () => {
  it('AU-USR-50 a database made by the first schema, with marks in it, opens on the second with every row kept and no writer yet [REQ-09][REQ-05]', async () => {
    const old = openWasmDb(await loadSqliteForTests(), { strict: true })
    await migrateUserDb(old, 5, MIGRATIONS.filter((m) => m.id === 1))
    await old.run('INSERT INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, removed, dirty) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['a', '2026-01-02', 'Alpha', 'rocks', 1, 2, 'local', 50, 0, 1])
    await old.run('INSERT INTO wishlist(place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at, removed, dirty) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ['w', '2026-01-03', 'Well', 'wells', 3, 4, 60, 1, 0])
    const upgraded = await openUserStore(old, 99)
    expect((await upgraded.visitedPage(10, 0))[0]).toEqual({ placeId: 'a', visitedOn: '2026-01-02', snapName: 'Alpha', snapLayer: 'rocks', snapLat5: 1, snapLon5: 2, source: 'local', updatedAt: 50, removed: 0, dirty: 1 })
    expect(await old.all('SELECT place_id, removed, writer FROM wishlist LIMIT 5')).toEqual([{ place_id: 'w', removed: 1, writer: null }])
    expect((await old.all('SELECT id, name FROM schema_migrations ORDER BY id LIMIT 5')).map((r) => r.id)).toEqual([1, 2])
  })

  it('AU-USR-51 the second schema adds writer to visited and wishlist and a table for rows set aside, and nothing else [REQ-09]', async () => {
    const info = async (t: string) => (await db.all<{ name: string }>(`PRAGMA table_info(${t})`)).map((r) => r.name)
    expect((await info('visited')).slice(-2)).toEqual(['dirty', 'writer'])
    expect((await info('wishlist')).slice(-2)).toEqual(['dirty', 'writer'])
    expect(await info('marks_aside')).toEqual(['sync_id', 'kind', 'place_id', 'day', 'snap_name', 'snap_layer', 'snap_lat5', 'snap_lon5', 'source', 'updated_at', 'writer'])
  })

  it('AU-USR-52 a mark made here carries this device as its writer once the device is known, and none before [REQ-08]', async () => {
    await store.setVisited(snap('a'), '2026-11-01', 'local', 10)
    expect(await db.all('SELECT writer FROM visited LIMIT 5')).toEqual([{ writer: null }])
    expect((await store.dirtyVisited(5))[0]).not.toHaveProperty('writer')
    await store.setSync(DEVICE_ID_KEY, 'dev-1')
    await store.setVisited(snap('b'), '2026-11-01', 'local', 20)
    await store.setWishlist(snap('w'), '2026-11-01', 20)
    await store.clearVisited('a', 30)
    expect(await db.all('SELECT place_id, writer FROM visited ORDER BY place_id LIMIT 5')).toEqual([
      { place_id: 'a', writer: 'dev-1' },
      { place_id: 'b', writer: 'dev-1' },
    ])
    expect((await store.dirtyWishlist(5))[0]).toMatchObject({ placeId: 'w', writer: 'dev-1' })
  })

  it('AU-USR-53 on equal milliseconds the larger writer wins, as on the server; a remote row keeps its writer [REQ-08]', async () => {
    await store.setSync(DEVICE_ID_KEY, 'bbb')
    await store.setVisited(snap('a', 'Mine'), '2026-11-01', 'local', 100)
    await store.setVisited(snap('b', 'Mine'), '2026-11-01', 'local', 100)
    await store.setVisited(snap('c', 'Mine'), '2026-11-01', 'local', 100)
    await store.applyRemoteVisited([remoteV('a', 100, 'aaa'), remoteV('b', 100, 'ccc'), remoteV('c', 100, 'bbb')])
    expect(await db.all('SELECT place_id, snap_name, writer, dirty FROM visited ORDER BY place_id LIMIT 5')).toEqual([
      { place_id: 'a', snap_name: 'Mine', writer: 'bbb', dirty: 1 },
      { place_id: 'b', snap_name: 'Remote', writer: 'ccc', dirty: 0 },
      { place_id: 'c', snap_name: 'Mine', writer: 'bbb', dirty: 1 },
    ])
  })

  it('AU-USR-54 a remote row for a mark whose writer was never known wins an equal moment, and applying it again changes nothing [REQ-08]', async () => {
    await store.setVisited(snap('a', 'Mine'), '2026-11-01', 'local', 100)
    await store.applyRemoteVisited([remoteV('a', 100, 'zzz')])
    await store.applyRemoteVisited([remoteV('a', 100, 'zzz')])
    expect(await db.all('SELECT snap_name, writer, dirty FROM visited LIMIT 5')).toEqual([{ snap_name: 'Remote', writer: 'zzz', dirty: 0 }])
    const w: WishRow = { placeId: 'w', addedOn: '2026-01-01', snapName: 'R', snapLayer: 'x', snapLat5: 1, snapLon5: 2, updatedAt: 5, removed: 0, dirty: 0, writer: 'q' }
    await store.applyRemoteWishlist([w])
    expect(await db.all('SELECT writer FROM wishlist LIMIT 5')).toEqual([{ writer: 'q' }])
  })
})

describe('UserStore: another account signs in', () => {
  async function seed(): Promise<void> {
    await store.setSync(DEVICE_ID_KEY, 'dev-1')
    await store.setVisited(snap('v-clean', 'Clean'), '2026-11-01', 'local', 10)
    await store.setVisited(snap('v-dirty', 'Dirty'), '2026-11-02', 'local', 20)
    await store.setVisited(snap('v-gone'), '2026-11-02', 'local', 20)
    await store.setWishlist(snap('w-clean'), '2026-11-03', 30)
    await store.setWishlist(snap('w-dirty'), '2026-11-03', 40)
    await store.markVisitedPushed(['v-clean', 'v-gone'], 20)
    await store.markWishlistPushed(['w-clean'], 30)
    await store.clearVisited('v-gone', 50)
    await store.setSync('marks.cursor', 'acctA.12')
    await store.setSync('marks.account', 'acctA')
  }

  it('AU-USR-55 setAsideMarks moves the account\'s synced rows out of sight, keeps rows not yet sent, clears the cursor and counts what it moved [REQ-09][REQ-07]', async () => {
    await seed()
    expect(await store.setAsideMarks('acctA')).toBe(2)
    expect(await store.visitedIds()).toEqual(new Set(['v-dirty']))
    expect(await store.wishlistIds()).toEqual(new Set(['w-dirty']))
    expect((await store.dirtyVisited(10)).map((r) => r.placeId).sort()).toEqual(['v-dirty', 'v-gone'])
    expect(await store.getSync('marks.cursor')).toBeNull()
    expect(await store.getSync('marks.account')).toBeNull()
    expect(await db.all('SELECT sync_id, kind, place_id, day, snap_name, writer FROM marks_aside ORDER BY kind, place_id LIMIT 10')).toEqual([
      { sync_id: 'acctA', kind: 'visited', place_id: 'v-clean', day: '2026-11-01', snap_name: 'Clean', writer: 'dev-1' },
      { sync_id: 'acctA', kind: 'wishlist', place_id: 'w-clean', day: '2026-11-03', snap_name: 'w-clean', writer: 'dev-1' },
    ])
    expect(await store.setAsideMarks('acctA')).toBe(0)
  })

  it('AU-USR-56 restoreAsideMarks brings the account\'s rows back to be sent again, except where the person has made a newer mark since, and empties the shelf [REQ-09]', async () => {
    await seed()
    await store.setAsideMarks('acctA')
    await store.setVisited(snap('v-clean', 'Newer'), '2026-12-01', 'local', 90)
    expect(await store.restoreAsideMarks('acctA')).toBe(1)
    expect(await db.all('SELECT place_id, snap_name, dirty, removed FROM visited ORDER BY place_id LIMIT 10')).toEqual([
      { place_id: 'v-clean', snap_name: 'Newer', dirty: 1, removed: 0 },
      { place_id: 'v-dirty', snap_name: 'Dirty', dirty: 1, removed: 0 },
      { place_id: 'v-gone', snap_name: 'v-gone', dirty: 1, removed: 1 },
    ])
    expect(await store.wishlistIds()).toEqual(new Set(['w-clean', 'w-dirty']))
    expect(await db.all('SELECT COUNT(*) AS n FROM marks_aside LIMIT 1')).toEqual([{ n: 0 }])
    expect(await store.restoreAsideMarks('acctB')).toBe(0)
  })

  it('AU-USR-57 setting aside is one transaction: a failure part way leaves every row where it was [REQ-09]', async () => {
    await seed()
    const wrap = (t: SqlTx): SqlTx => ({
      all: (s, p) => t.all(s, p),
      run: (s, p) => (s.startsWith('DELETE FROM wishlist') ? Promise.reject(new Error('disk full')) : t.run(s, p)),
      exec: (s) => t.exec(s),
    })
    const failing: SqlDb = { ...wrap(db), transaction: (fn) => db.transaction((tx) => fn(wrap(tx))), close: () => db.close() }
    const broken = await openUserStore(failing, 1)
    await expect(broken.setAsideMarks('acctA')).rejects.toThrow('disk full')
    expect(await store.visitedIds()).toEqual(new Set(['v-clean', 'v-dirty']))
    expect(await store.getSync('marks.cursor')).toBe('acctA.12')
    expect(await db.all('SELECT COUNT(*) AS n FROM marks_aside LIMIT 1')).toEqual([{ n: 0 }])
  })

  it('AU-USR-58 after the account is deleted the marks either all go (ticked) or all stay and are sent to whichever account comes next [REQ-14][REQ-09]', async () => {
    await seed()
    await store.setAsideMarks('acctOld')
    await store.setSync('marks.cursor', 'acctA.12')
    await store.detachMarks({ clear: false })
    expect(await store.visitedIds()).toEqual(new Set(['v-dirty']))
    expect((await store.dirtyVisited(10)).map((r) => r.placeId)).toEqual(['v-dirty'])
    expect(await store.getSync('marks.cursor')).toBeNull()
    expect(await store.getSync('marks.account')).toBeNull()
    await store.markVisitedPushed(['v-dirty'], 100)
    await store.detachMarks({ clear: false })
    expect((await store.dirtyVisited(10)).map((r) => r.placeId)).toEqual(['v-dirty'])
    await store.detachMarks({ clear: true })
    expect(await store.visitedIds()).toEqual(new Set())
    expect(await store.wishlistIds()).toEqual(new Set())
    expect(await db.all('SELECT COUNT(*) AS n FROM marks_aside LIMIT 1')).toEqual([{ n: 0 }])
    await store.setVisited(snap('after'), '2026-12-01', 'local', 200)
    expect(await store.visitedIds()).toEqual(new Set(['after']))
  })

  it('AU-USR-59 wipeAll also empties the shelf of set-aside rows [REQ-09]', async () => {
    await seed()
    await store.setAsideMarks('acctA')
    await (store as unknown as { wipeAll(): Promise<void> }).wipeAll()
    expect(await db.all('SELECT COUNT(*) AS n FROM marks_aside LIMIT 1')).toEqual([{ n: 0 }])
  })

  it('AU-USR-60 a sent report from the first schema can wait as withdrawing, is listed by that state and kept across a restart, then becomes withdrawn [REQ-14][REQ-05]', async () => {
    const old = openWasmDb(await loadSqliteForTests(), { strict: true })
    await migrateUserDb(old, 5, MIGRATIONS.filter((m) => m.id === 1))
    await old.run(
      'INSERT INTO reports(client_id, place_id, state, created_at, updated_at, body, snap_name, snap_layer, snap_lat5, snap_lon5, attempts, sent_at, server_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['r1', 'p1', 'sent', 10, 10, '{}', 'N', 'rocks', 5, 6, 1, 20, 'srv-1'],
    )
    const first = await openUserStore(old, 99)
    await first.updateReport('r1', { state: 'withdrawing' }, 30)
    expect((await first.listReports({ states: ['withdrawing'], limit: 5 })).map((r) => r.clientId)).toEqual(['r1'])
    const again = await openUserStore(old, 100)
    expect(await again.getReport('r1')).toMatchObject({ state: 'withdrawing', serverId: 'srv-1', updatedAt: 30 })
    expect((await again.listReports({ states: ['queued', 'sending', 'withdrawing'], limit: 5 })).map((r) => r.clientId)).toEqual(['r1'])
    await again.updateReport('r1', { state: 'withdrawn' }, 40)
    expect(await again.listReports({ states: ['withdrawing'], limit: 5 })).toEqual([])
    expect(await again.getReport('r1')).toMatchObject({ state: 'withdrawn' })
  })
})
