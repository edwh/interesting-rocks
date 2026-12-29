// The user database as accounts need it (milestone 4): migration 2 (a writer on every mark, the place for one account's
// rows to be set aside), the exact tie-break on equal milliseconds, and what happens to the marks when a different
// account signs in or the account is deleted (api.md 17, data.md 6.3 and open issue 4).
import { beforeEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrateUserDb } from '@rocks/core/data'
import type { PlaceSnap, SqlDb, SqlTx, UserStore, VisitedRow, WishRow } from '@rocks/core/ports'
import { openWasmDb } from './sqlWasm'
import { loadSqliteForTests } from './testing/loadSqlite'
import { UserDb021 } from './testing/user021'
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
    expect((await old.all('SELECT id, name FROM schema_migrations ORDER BY id LIMIT 9')).map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('AU-USR-51 the second schema adds writer to visited and wishlist and a table for rows set aside, and nothing else [REQ-09]', async () => {
    const second = openWasmDb(await loadSqliteForTests(), { strict: true })
    await migrateUserDb(second, 5, MIGRATIONS.filter((m) => m.id <= 2))
    const info = async (t: string) => (await second.all<{ name: string }>(`PRAGMA table_info(${t})`)).map((r) => r.name)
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

  it('AU-USR-58 after the account is deleted the marks either all go (ticked) or all stay and are sent to whichever account comes next; another account\'s shelf is not touched [REQ-14][REQ-09]', async () => {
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
    // acctOld's rows are another person's (decision I-36): they wait for acctOld, or go by pruneAside
    expect(await db.all('SELECT sync_id, COUNT(*) AS n FROM marks_aside GROUP BY sync_id LIMIT 5')).toEqual([{ sync_id: 'acctOld', n: 2 }])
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

describe('UserStore: every report and mark belongs to its account (migration 3, decision I-36)', () => {
  const rep = (id: string, state: string, at: number) => ({ clientId: id, placeId: 'angel', state, createdAt: at, body: '{"fix":{"lat":54.9141,"lon":-1.5895,"accuracyM":8}}', snapName: 'Angel', snapLayer: 'rocks', snapLat5: 5491410, snapLon5: -158950 })

  /** The phone of AR-01 as version 0.2.1 left it: A signed in, an Angel mark synced, then offline a report, a Kelpies mark, the Angel removed, and an earlier report being withdrawn. */
  async function phone021(): Promise<UserDb021> {
    const old = await UserDb021.open(openWasmDb(await loadSqliteForTests(), { strict: true }), 5)
    await old.setSync(DEVICE_ID_KEY, 'dev-1')
    await old.setSession({ email: 'a@example.com', syncId: 'acctA' }, 'acctA')
    await old.setVisited(snap('angel'), '2026-12-01', 'local', 10)
    await old.setWishlist(snap('w-synced'), '2026-12-01', 10)
    await old.markVisitedPushed(['angel'], 10)
    await old.markWishlistPushed(['w-synced'], 10)
    await old.setSync('marks.account', 'acctA')
    await old.insertReport(rep('r-sent', 'sent', 15))
    await old.setReportState('r-sent', 'withdrawing', 18)
    await old.insertReport(rep('r-queued', 'queued', 20))
    await old.setVisited(snap('kelpies'), '2026-12-02', 'local', 30)
    await old.clearVisited('angel', 40)
    return old
  }

  it('AU-USR-61 a database written by 0.2.1 opens with its reports and its synced marks and removals the account\'s whose marks it held; marks not yet sent have none [REQ-14][REQ-09][REQ-05]', async () => {
    const old = await phone021()
    await old.setSession(null, 'acctA') // A signed out before the update
    const s = await openUserStore(old.db, 99)
    expect(await old.db.all('SELECT client_id, state, account FROM reports ORDER BY client_id LIMIT 5')).toEqual([
      { client_id: 'r-queued', state: 'queued', account: 'acctA' },
      { client_id: 'r-sent', state: 'withdrawing', account: 'acctA' },
    ])
    expect(await old.db.all('SELECT place_id, removed, dirty, account FROM visited ORDER BY place_id LIMIT 5')).toEqual([
      { place_id: 'angel', removed: 1, dirty: 1, account: 'acctA' },
      { place_id: 'kelpies', removed: 0, dirty: 1, account: null },
    ])
    expect(await old.db.all('SELECT place_id, account FROM wishlist LIMIT 5')).toEqual([{ place_id: 'w-synced', account: 'acctA' }])
    // B never sees or sends A's reports; signed out the phone still lists A's
    expect(await s.dueReports(100, 20, 'acctB')).toEqual([])
    expect(await s.listReports({ limit: 10, account: 'acctB' })).toEqual([])
    expect((await s.listReports({ limit: 10, account: null })).map((r) => r.clientId)).toEqual(['r-queued', 'r-sent'])
    expect((await s.dueReports(100, 20, 'acctA')).map((r) => r.clientId)).toEqual(['r-queued'])
    expect((await s.listReports({ states: ['withdrawing'], limit: 10, account: 'acctA' })).map((r) => r.clientId)).toEqual(['r-sent'])
  })

  it('AU-USR-62 a shelf from 0.2.1 comes through migration 3 as synced rows, noted as put aside with no date yet [REQ-09][REQ-05]', async () => {
    const old = await phone021()
    await old.setAsideMarks('acctA')
    await openUserStore(old.db, 99)
    expect(await old.db.all('SELECT sync_id, place_id, removed, dirty FROM marks_aside ORDER BY place_id LIMIT 5')).toEqual([{ sync_id: 'acctA', place_id: 'w-synced', removed: 0, dirty: 0 }])
    expect(await old.db.all('SELECT sync_id, since FROM accounts_aside LIMIT 5')).toEqual([{ sync_id: 'acctA', since: null }])
  })

  it('AU-USR-63 setAsideMarks takes every row of the account, sent or not, removals too, and restoreAsideMarks gives them back to it to be sent [REQ-09][REQ-14]', async () => {
    await store.setSync(DEVICE_ID_KEY, 'dev-1')
    await store.setSync('marks.account', 'acctA')
    await store.setVisited(snap('angel'), '2026-12-01', 'local', 10)
    await store.markVisitedPushed(['angel'], 10)
    await store.setVisited(snap('kelpies'), '2026-12-02', 'local', 30)
    await store.clearVisited('angel', 40)
    await store.setWishlist(snap('w'), '2026-12-02', 30)
    expect(await store.setAsideMarks('acctA')).toBe(3)
    expect(await store.dirtyVisited(10)).toEqual([])
    expect(await store.dirtyWishlist(10)).toEqual([])
    expect(await db.all('SELECT COUNT(*) AS n FROM visited LIMIT 1')).toEqual([{ n: 0 }])
    await store.setSync('marks.account', 'acctB')
    await store.setVisited(snap('angel'), '2026-11-11', 'local', 50)
    await store.markVisitedPushed(['angel'], 50)
    expect(await store.setAsideMarks('acctB')).toBe(1)
    expect(await store.restoreAsideMarks('acctA')).toBe(3)
    expect(await db.all('SELECT place_id, removed, dirty, account FROM visited ORDER BY place_id LIMIT 5')).toEqual([
      { place_id: 'angel', removed: 1, dirty: 1, account: 'acctA' },
      { place_id: 'kelpies', removed: 0, dirty: 1, account: 'acctA' },
    ])
    expect(await db.all('SELECT sync_id, place_id, removed FROM marks_aside LIMIT 5')).toEqual([{ sync_id: 'acctB', place_id: 'angel', removed: 0 }])
  })

  it('AU-USR-64 rows of no account are claimed by the next account; pushes never include another account\'s rows [REQ-09]', async () => {
    await store.setVisited(snap('legacy'), '2026-12-01', 'local', 10)
    await store.setSync('marks.account', 'acctA')
    await store.setVisited(snap('mine'), '2026-12-01', 'local', 20)
    await db.run('UPDATE visited SET account = ? WHERE place_id = ?', ['acctZ', 'mine'])
    expect((await store.dirtyVisited(10)).map((r) => r.placeId)).toEqual(['legacy'])
    expect(await store.claimMarks('acctA')).toBe(1)
    expect(await db.all('SELECT place_id, account FROM visited ORDER BY place_id LIMIT 5')).toEqual([
      { place_id: 'legacy', account: 'acctA' },
      { place_id: 'mine', account: 'acctZ' },
    ])
  })

  it('AU-USR-65 pruneAside removes the shelf and the reports of an account put aside for longer than the limit, and keeps the owner\'s and younger ones [REQ-14][REQ-09]', async () => {
    const DAY = 86_400_000
    await store.insertReport({ ...rep('r-a', 'queued', 1), account: 'acctA' })
    await store.insertReport({ ...rep('r-b', 'queued', 2), account: 'acctB' })
    await store.insertReport({ ...rep('r-c', 'sent', 3), account: 'acctC' })
    await store.insertReport({ ...rep('r-none', 'queued', 4), account: null })
    await store.setSync('marks.account', 'acctA')
    await store.setVisited(snap('a1'), '2026-12-01', 'local', 10)
    await store.setAsideMarks('acctA') // A put aside now (since not yet known)
    await store.setSync('marks.account', 'acctC')
    expect(await store.pruneAside(1000, 90 * DAY)).toBe(0)
    expect(await db.all('SELECT sync_id, since FROM accounts_aside ORDER BY sync_id LIMIT 5')).toEqual([
      { sync_id: 'acctA', since: 1000 },
      { sync_id: 'acctB', since: 1000 },
    ])
    expect(await store.pruneAside(1000 + 90 * DAY - 1, 90 * DAY)).toBe(0)
    expect(await store.pruneAside(1000 + 90 * DAY, 90 * DAY)).toBe(2)
    expect((await store.listReports({ limit: 10 })).map((r) => r.clientId)).toEqual(['r-none', 'r-c'])
    expect(await db.all('SELECT COUNT(*) AS n FROM marks_aside LIMIT 1')).toEqual([{ n: 0 }])
    expect(await db.all('SELECT COUNT(*) AS n FROM accounts_aside LIMIT 1')).toEqual([{ n: 0 }])
  })

  it('AU-USR-65b pruneAside keeps an account\'s visit removal that has not been sent, and drops the rest of its shelf [REQ-14][REQ-09]', async () => {
    const DAY = 86_400_000
    await store.setSync('marks.account', 'acctA')
    await store.setVisited(snap('a1'), '2026-12-01', 'local', 10)
    await store.setVisited(snap('a2'), '2026-12-01', 'local', 10)
    await store.markVisitedPushed(['a1', 'a2'], 10)
    await store.clearVisited('a2', 20) // a removal not sent yet
    await store.setAsideMarks('acctA')
    await store.setSync('marks.account', 'acctC')
    await store.pruneAside(1000, 90 * DAY)
    await store.pruneAside(1000 + 90 * DAY, 90 * DAY)
    expect(await db.all('SELECT place_id, removed, dirty FROM marks_aside ORDER BY place_id LIMIT 5')).toEqual([{ place_id: 'a2', removed: 1, dirty: 1 }])
  })

  it('AU-USR-66 the visit logs kept for later of an account put aside are counted with its rows and go with them after the limit; the owner\'s, younger ones and those of no account stay (review 4, A3) [REQ-14][REQ-09]', async () => {
    const DAY = 86_400_000
    // the key a draft is kept under (lib/reports/drafts.ts draftKey): reports.draft.<place>@<account>; the value names it too
    const draft = (place: string, account?: string): [string, string] => [`reports.draft.${place}${account === undefined ? '' : `@${account}`}`, JSON.stringify({ v: 1, id: `id-${place}`, ...(account === undefined ? {} : { account }) })]
    await store.setSync('marks.account', 'acctOwner')
    for (const [k, v] of [draft('p1', 'acctOwner'), draft('p1', 'acctGone'), draft('p2', 'acctGone'), draft('p4')]) await store.setSetting(k, v)
    // acctGone has nothing on the phone but its drafts: they alone put it aside
    expect(await store.pruneAside(1000, 90 * DAY)).toBe(0)
    expect(await db.all('SELECT sync_id FROM accounts_aside ORDER BY sync_id LIMIT 5')).toEqual([{ sync_id: 'acctGone' }])
    // acctYoung keeps two later
    await store.setSetting(...draft('p3', 'acctYoung'))
    await store.setSetting(...draft('p5', 'acctYoung'))
    expect(await store.pruneAside(1000 + 60 * DAY, 90 * DAY)).toBe(0)
    expect(await store.pruneAside(1000 + 90 * DAY, 90 * DAY)).toBe(1)
    const left = Object.entries(await store.settingsWithPrefix('reports.draft.')).filter(([, v]) => v !== '').map(([k]) => k)
    expect(left).toEqual(['reports.draft.p1@acctOwner', 'reports.draft.p3@acctYoung', 'reports.draft.p4', 'reports.draft.p5@acctYoung'])
  })
})
