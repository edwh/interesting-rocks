import { beforeEach, describe, expect, it } from 'vitest'
import { UserDbTooNew } from '@rocks/core/data'
import type { AlertEventRow, PlaceSnap, SqlDb, SqlTx, UserStore } from '@rocks/core/ports'
import { openWasmDb } from './sqlWasm'
import { loadSqliteForTests } from './testing/loadSqlite'
import { openUserStore } from './user'

const snap = (id: string, name = id, layer = 'rocks', lat5 = 5100000, lon5 = -100000): PlaceSnap => ({ placeId: id, name, layer, lat5, lon5 })

async function fresh(): Promise<{ db: SqlDb; store: UserStore }> {
  const db = openWasmDb(await loadSqliteForTests(), { strict: true })
  return { db, store: await openUserStore(db, 1000) }
}

/** Fails the next statement whose text contains `fragment`, to prove a transaction rolls back. */
function failing(db: SqlDb, fragment: string): SqlDb {
  const wrap = (t: SqlTx): SqlTx => ({
    all: (s, p) => t.all(s, p),
    run: (s, p) => (s.includes(fragment) ? Promise.reject(new Error('disk full')) : t.run(s, p)),
    exec: (s) => t.exec(s),
  })
  return { ...wrap(db), transaction: (fn) => db.transaction((tx) => fn(wrap(tx))), close: () => db.close() }
}

let db: SqlDb
let store: UserStore
beforeEach(async () => {
  ;({ db, store } = await fresh())
})

describe('UserStore: the database and its migrations', () => {
  it('AU-USR-01 a fresh database gets every table of data.md 6.3, and opening again changes nothing [REQ-09][REQ-05]', async () => {
    const tables = (await db.all<{ name: string }>('SELECT name FROM sqlite_master WHERE type = ? ORDER BY name LIMIT 100', ['table'])).map((r) => r.name)
    expect(tables).toEqual(
      ['accounts_aside', 'alert_history', 'community_status', 'marks_aside', 'my_comments', 'my_photos', 'my_places', 'orphans', 'outbox', 'place_links', 'reports', 'schema_migrations', 'settings', 'sync_state', 'visited', 'wishlist'].sort(),
    )
    const before = await db.all('SELECT * FROM schema_migrations LIMIT 10')
    await openUserStore(db, 99999)
    expect(await db.all('SELECT * FROM schema_migrations LIMIT 10')).toEqual(before)
    expect(before).toEqual([
      { id: 1, name: 'initial', applied_at: 1000 },
      { id: 2, name: 'accounts', applied_at: 1000 },
      { id: 3, name: 'owners', applied_at: 1000 },
      { id: 4, name: 'photos', applied_at: 1000 },
      { id: 5, name: 'photo_credit', applied_at: 1000 },
      { id: 6, name: 'my_places', applied_at: 1000 },
      { id: 7, name: 'my_comments', applied_at: 1000 },
    ])
  })

  it('AU-USR-02 a database written by a newer app throws UserDbTooNew and nothing is written [REQ-09][REQ-05]', async () => {
    await db.run('INSERT INTO schema_migrations(id, name, applied_at) VALUES (?, ?, ?)', [8, 'future', 1])
    const snapshot = JSON.stringify(await db.all('SELECT name, sql FROM sqlite_master ORDER BY name LIMIT 100'))
    await expect(openUserStore(db, 5)).rejects.toBeInstanceOf(UserDbTooNew)
    expect(JSON.stringify(await db.all('SELECT name, sql FROM sqlite_master ORDER BY name LIMIT 100'))).toBe(snapshot)
  })

  it('AU-USR-03 the migration text is the schema of data.md 6.3: the columns of visited, wishlist and reports [REQ-09]', async () => {
    const info = async (t: string) => (await db.all<{ name: string }>(`PRAGMA table_info(${t})`)).map((r) => r.name)
    expect(await info('visited')).toEqual(['place_id', 'visited_on', 'snap_name', 'snap_layer', 'snap_lat5', 'snap_lon5', 'source', 'updated_at', 'removed', 'dirty', 'writer', 'account'])
    expect(await info('wishlist')).toEqual(['place_id', 'added_on', 'snap_name', 'snap_layer', 'snap_lat5', 'snap_lon5', 'updated_at', 'removed', 'dirty', 'writer', 'account'])
    expect(await info('reports')).toEqual(['client_id', 'place_id', 'state', 'created_at', 'updated_at', 'body', 'snap_name', 'snap_layer', 'snap_lat5', 'snap_lon5', 'attempts', 'next_attempt_at', 'last_error', 'sent_at', 'server_id', 'account'])
    expect(await info('orphans')).toContain('since_data_version')
  })
})

describe('UserStore: visited and wishlist', () => {
  it('AU-USR-10 marking visited keeps the place snapshot, marks the row dirty, and shows in ids and pages newest first [REQ-09]', async () => {
    await store.setVisited(snap('a', 'Alpha', 'rocks', 5100001, -100002), '2026-11-01', 'local', 10)
    await store.setVisited(snap('b'), '2026-12-01', 'notification', 20)
    await store.setVisited(snap('c'), '2026-12-01', 'local', 30)
    expect(await store.visitedIds()).toEqual(new Set(['a', 'b', 'c']))
    const page = await store.visitedPage(10, 0)
    expect(page.map((r) => r.placeId)).toEqual(['b', 'c', 'a'])
    expect(page[2]).toEqual({ placeId: 'a', visitedOn: '2026-11-01', snapName: 'Alpha', snapLayer: 'rocks', snapLat5: 5100001, snapLon5: -100002, source: 'local', updatedAt: 10, removed: 0, dirty: 1 })
    expect((await store.visitedPage(1, 1)).map((r) => r.placeId)).toEqual(['c'])
  })

  it('AU-USR-11 unmarking leaves a tombstone that hides the place and is still sent; marking again brings it back dirty [REQ-09][REQ-08]', async () => {
    await store.setVisited(snap('a'), '2026-11-01', 'local', 10)
    await store.clearVisited('a', 20)
    expect(await store.visitedIds()).toEqual(new Set())
    expect(await store.visitedPage(10, 0)).toEqual([])
    expect(await store.dirtyVisited(10)).toMatchObject([{ placeId: 'a', removed: 1, dirty: 1, updatedAt: 20 }])
    await store.setVisited(snap('a'), '2026-11-05', 'local', 30)
    expect(await store.visitedIds()).toEqual(new Set(['a']))
    expect(await store.dirtyVisited(10)).toMatchObject([{ placeId: 'a', removed: 0, visitedOn: '2026-11-05' }])
    await store.clearVisited('nothing', 40)
    expect(await store.dirtyVisited(10)).toHaveLength(1)
  })

  it('AU-USR-12 a push clears dirty only for rows not changed since, and deletes clean tombstones [REQ-08]', async () => {
    await store.setVisited(snap('a'), '2026-11-01', 'local', 10)
    await store.setVisited(snap('b'), '2026-11-01', 'local', 10)
    await store.setVisited(snap('c'), '2026-11-01', 'local', 10)
    await store.clearVisited('c', 15)
    await store.setVisited(snap('b'), '2026-11-02', 'local', 25) // changed after the push began
    await store.markVisitedPushed(['a', 'b', 'c'], 20)
    expect((await store.dirtyVisited(10)).map((r) => r.placeId)).toEqual(['b'])
    expect(await store.visitedIds()).toEqual(new Set(['a', 'b']))
    expect((await db.all('SELECT place_id FROM visited ORDER BY place_id LIMIT 10')).map((r) => r.place_id)).toEqual(['a', 'b'])
  })

  it('AU-USR-13b a removal is never stamped before the mark it replaces, and a turned-away row can be stamped again while unchanged [REQ-09]', async () => {
    await store.setVisited(snap('a'), '2026-11-01', 'local', 500) // marked while the phone clock was ahead
    await store.clearVisited('a', 100) // removed with the corrected clock
    expect(await store.dirtyVisited(10)).toMatchObject([{ placeId: 'a', removed: 1, updatedAt: 501 }])
    await store.restampVisited('a', 501, 120)
    expect(await store.dirtyVisited(10)).toMatchObject([{ placeId: 'a', removed: 1, dirty: 1, updatedAt: 120 }])
    await store.restampVisited('a', 501, 130) // no longer the stamp it had: left alone
    expect(await store.dirtyVisited(10)).toMatchObject([{ updatedAt: 120 }])
    await store.setWishlist(snap('w'), '2026-11-01', 500)
    await store.clearWishlist('w', 100)
    await store.restampWishlist('w', 501, 140)
    expect(await store.dirtyWishlist(10)).toMatchObject([{ placeId: 'w', removed: 1, updatedAt: 140 }])
  })

  it('AU-USR-13 a remote row wins only where it is newer, arrives clean, and a remote removal leaves nothing behind [REQ-08]', async () => {
    await store.setVisited(snap('a'), '2026-11-01', 'local', 100)
    await store.setVisited(snap('b'), '2026-11-01', 'local', 100)
    await store.setVisited(snap('d'), '2026-11-01', 'local', 100)
    const row = (placeId: string, updatedAt: number, removed: 0 | 1 = 0) => ({ placeId, visitedOn: '2026-10-01', snapName: 'Remote', snapLayer: 'caves', snapLat5: 5, snapLon5: 6, source: 'remote', updatedAt, removed, dirty: 0 as const })
    await store.applyRemoteVisited([row('a', 100), row('b', 200), row('c', 50), row('d', 300, 1)])
    const all = await db.all('SELECT * FROM visited ORDER BY place_id LIMIT 10')
    expect(all.map((r) => [r.place_id, r.snap_name, r.dirty, r.updated_at])).toEqual([
      ['a', 'a', 1, 100],
      ['b', 'Remote', 0, 200],
      ['c', 'Remote', 0, 50],
    ])
  })

  it('AU-USR-14 the wishlist behaves the same way [REQ-09]', async () => {
    await store.setWishlist(snap('w1', 'One'), '2026-11-01', 10)
    await store.setWishlist(snap('w2', 'Two'), '2026-12-01', 20)
    expect((await store.wishlistPage(10, 0)).map((r) => r.placeId)).toEqual(['w2', 'w1'])
    await store.clearWishlist('w1', 30)
    expect(await store.wishlistIds()).toEqual(new Set(['w2']))
    expect(await store.dirtyWishlist(10)).toHaveLength(2)
    await store.markWishlistPushed(['w1', 'w2'], 30)
    expect(await store.dirtyWishlist(10)).toEqual([])
    expect(await db.all('SELECT place_id FROM wishlist LIMIT 10')).toEqual([{ place_id: 'w2' }])
    await store.applyRemoteWishlist([{ placeId: 'w3', addedOn: '2026-01-01', snapName: 'R', snapLayer: 'x', snapLat5: 1, snapLon5: 2, updatedAt: 99, removed: 0, dirty: 0 }])
    expect(await store.wishlistIds()).toEqual(new Set(['w2', 'w3']))
  })

  it('AU-USR-15 bad input is refused before it reaches the database: dates, positions, page sizes [REQ-09]', async () => {
    await expect(store.setVisited(snap('a'), '2026-1-1', 'local', 1)).rejects.toThrow(RangeError)
    await expect(store.setVisited(snap('a', 'a', 'rocks', 51.5, 0), '2026-01-01', 'local', 1)).rejects.toThrow(RangeError)
    await expect(store.setVisited(snap(''), '2026-01-01', 'local', 1)).rejects.toThrow(RangeError)
    await expect(store.visitedPage(501, 0)).rejects.toThrow(RangeError)
    await expect(store.dirtyVisited(201)).rejects.toThrow(RangeError)
    await expect(store.dirtyWishlist(0)).rejects.toThrow(RangeError)
  })

  it('AU-USR-16 thousands of saved places: ids come back in full although one read returns at most 5,000 rows [REQ-09]', async () => {
    await db.transaction(async (tx) => {
      for (let i = 0; i < 6500; i++) {
        await tx.run('INSERT INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [`p${String(i).padStart(5, '0')}`, '2026-01-01', 'n', 'l', 1, 2, i])
      }
    })
    expect((await store.visitedIds()).size).toBe(6500)
    const exported = await store.exportAll()
    expect(exported.visited).toHaveLength(6500)
  })
})

describe('UserStore: reports, outbox, status, settings, sync and alert history', () => {
  const report = (id: string, createdAt: number, placeId = 'p', state = 'queued') => ({ clientId: id, placeId, state, createdAt, body: `{"id":"${id}"}`, snapName: 'N', snapLayer: 'rocks', snapLat5: 5, snapLon5: 6 })

  it('AU-USR-20 reports: insert, get, list newest first with filters, due in order, update and delete rules [REQ-07]', async () => {
    await store.insertReport(report('r1', 10, 'p1'))
    await store.insertReport(report('r2', 20, 'p1', 'draft'))
    await store.insertReport(report('r3', 30, 'p2'))
    expect(await store.getReport('r1')).toMatchObject({ clientId: 'r1', state: 'queued', attempts: 0, nextAttemptAt: null, sentAt: null, updatedAt: 10, body: '{"id":"r1"}' })
    expect(await store.getReport('zzz')).toBeNull()
    expect((await store.listReports({ limit: 10 })).map((r) => r.clientId)).toEqual(['r3', 'r2', 'r1'])
    expect((await store.listReports({ placeId: 'p1', limit: 10 })).map((r) => r.clientId)).toEqual(['r2', 'r1'])
    expect((await store.listReports({ states: ['draft'], limit: 10 })).map((r) => r.clientId)).toEqual(['r2'])
    expect(await store.listReports({ states: [], limit: 10 })).toEqual([])
    expect((await store.dueReports(100, 20)).map((r) => r.clientId)).toEqual(['r1', 'r3'])
    await store.updateReport('r1', { attempts: 1, nextAttemptAt: 500, lastError: 'offline' }, 50)
    expect((await store.dueReports(100, 20)).map((r) => r.clientId)).toEqual(['r3'])
    expect((await store.dueReports(500, 20)).map((r) => r.clientId)).toEqual(['r1', 'r3'])
    await store.updateReport('r1', { state: 'sent', sentAt: 600, serverId: 'srv-1', nextAttemptAt: null }, 60)
    expect(await store.getReport('r1')).toMatchObject({ state: 'sent', sentAt: 600, serverId: 'srv-1', nextAttemptAt: null, lastError: 'offline', updatedAt: 60 })
    await store.deleteReport('r1') // sent: kept
    await store.deleteReport('r2') // draft: deleted
    expect((await store.listReports({ limit: 10 })).map((r) => r.clientId)).toEqual(['r3', 'r1'])
    await expect(store.updateReport('r1', { clientId: 'x' } as never, 1)).rejects.toThrow(RangeError)
    await expect(store.updateReport('r1', { state: "x'; DROP TABLE reports" }, 1)).resolves.toBeUndefined()
    expect(await store.getReport('r1')).toMatchObject({ state: "x'; DROP TABLE reports" })
    await expect(store.dueReports(1, 21)).rejects.toThrow(RangeError)
    await expect(store.listReports({ limit: 501 })).rejects.toThrow(RangeError)
  })

  it('AU-USR-21 the outbox: queued messages due in order, updated and kept [REQ-11]', async () => {
    await store.insertOutbox({ clientId: 'o1', kind: 'suggestion', state: 'queued', createdAt: 5, body: '{}' })
    await store.insertOutbox({ clientId: 'o2', kind: 'suggestion', state: 'queued', createdAt: 3, body: '{}' })
    expect((await store.dueOutbox(10, 20)).map((o) => o.clientId)).toEqual(['o2', 'o1'])
    await store.updateOutbox('o2', { state: 'sent' }, 11)
    await store.updateOutbox('o1', { attempts: 2, nextAttemptAt: 100, lastError: 'x' }, 12)
    expect(await store.dueOutbox(10, 20)).toEqual([])
    expect((await store.dueOutbox(100, 20)).map((o) => [o.clientId, o.attempts, o.lastError])).toEqual([['o1', 2, 'x']])
  })

  it('AU-USR-22 the community status cache: put replaces, get answers in chunks of 500, prune keeps the newest [REQ-08]', async () => {
    const rows = Array.from({ length: 1300 }, (_, i) => ({ placeId: `p${i}`, body: `{"i":${i}}`, fetchedAt: i }))
    await store.putStatus(rows)
    await store.putStatus([{ placeId: 'p0', body: '{"i":"again"}', fetchedAt: 5000 }])
    const got = await store.getStatus([...rows.map((r) => r.placeId), 'missing'])
    expect(got.size).toBe(1300)
    expect(got.get('p0')).toEqual({ body: '{"i":"again"}', fetchedAt: 5000 })
    await store.pruneStatus(2000)
    expect((await store.getStatus(['p1'])).size).toBe(1)
    await store.pruneStatus(100)
    const left = await db.all<{ c: number }>('SELECT COUNT(*) AS c FROM community_status LIMIT 1')
    expect(left[0]!.c).toBe(100)
    expect((await store.getStatus(['p0'])).size).toBe(1)
    expect((await store.getStatus(['p1'])).size).toBe(0)
    expect((await store.getStatus(['p1299'])).size).toBe(1)
    await store.pruneStatus(0)
    expect((await db.all<{ c: number }>('SELECT COUNT(*) AS c FROM community_status LIMIT 1'))[0]!.c).toBe(0)
  })

  it('AU-USR-23 settings and sync cursors: get, set, replace, the prefix query treats % and _ as plain, the 64 KB limit [REQ-05]', async () => {
    expect(await store.getSetting('ui.units')).toBeNull()
    await store.setSetting('ui.units', '"mi"')
    await store.setSetting('ui.units', '"km"')
    await store.setSetting('ui.text', '1')
    await store.setSetting('uiXtext', '2')
    await store.setSetting('data.reconciled', 'v1')
    await store.setSetting('a%b', '3')
    await store.setSetting('axb', '4')
    expect(await store.getSetting('ui.units')).toBe('"km"')
    expect(await store.settingsWithPrefix('ui.')).toEqual({ 'ui.text': '1', 'ui.units': '"km"' })
    expect(await store.settingsWithPrefix('a%')).toEqual({ 'a%b': '3' })
    expect(await store.settingsWithPrefix('nothing.')).toEqual({})
    await expect(store.setSetting('big', 'x'.repeat(64 * 1024 + 1))).rejects.toThrow(RangeError)
    await store.setSetting('big', 'x'.repeat(64 * 1024))
    expect(await store.getSync('cursor')).toBeNull()
    await store.setSync('cursor', 'abc')
    await store.setSync('cursor', 'def')
    expect(await store.getSync('cursor')).toBe('def')
  })

  const ev = (id: string, at: number, placeId = 'p'): AlertEventRow => ({ eventId: id, placeId, at, kind: 'shown', snapName: 'N', snapLayer: 'l', dataVersion: 'v', body: null })

  it('AU-USR-24 alert history: a repeated event id is ignored and not counted, history is newest first, pruning drops the old [REQ-12]', async () => {
    expect(await store.appendAlertEvents([ev('e1', 10), ev('e2', 20), ev('e3', 30, 'q')])).toBe(3)
    expect(await store.appendAlertEvents([ev('e2', 99), ev('e4', 40)])).toBe(1)
    expect((await store.alertEventsFor('p', 10)).map((e) => e.eventId)).toEqual(['e4', 'e2', 'e1'])
    expect((await store.alertEventsFor('p', 10))[1]!.at).toBe(20)
    expect((await store.recentAlertEvents(2)).map((e) => e.eventId)).toEqual(['e4', 'e3'])
    await store.pruneAlertEvents(25)
    expect((await store.recentAlertEvents(10)).map((e) => e.eventId)).toEqual(['e4', 'e3'])
    await expect(store.appendAlertEvents(Array.from({ length: 201 }, (_, i) => ev(`x${i}`, i)))).rejects.toThrow(RangeError)
    expect(await store.appendAlertEvents([])).toBe(0)
  })

  it('AU-USR-25 a batch of alert events is one transaction: a failure part way leaves none of it [REQ-12]', async () => {
    const broken = await openUserStore(failing(db, 'INSERT OR IGNORE INTO alert_history'), 1)
    await expect(broken.appendAlertEvents([ev('e1', 1), ev('e2', 2)])).rejects.toThrow('disk full')
    expect(await store.recentAlertEvents(10)).toEqual([])
  })
})

describe('UserStore: reconciliation operations', () => {
  it('AU-USR-30 listTracked gives one row per id with the snapshot from visited, else wishlist, else orphans, without tombstones, in pages [REQ-05]', async () => {
    await store.setVisited(snap('both', 'FromVisited'), '2026-01-01', 'local', 1)
    await store.setWishlist(snap('both', 'FromWishlist'), '2026-01-01', 1)
    await store.setWishlist(snap('wish', 'W'), '2026-01-01', 1)
    await store.setVisited(snap('gone'), '2026-01-01', 'local', 1)
    await store.clearVisited('gone', 2)
    await store.upsertOrphan({ placeId: 'orph', reason: 'removed', sinceDataVersion: 'v1', candidateId: null, dismissed: 0, snapName: 'O', snapLayer: 'l', snapLat5: 1, snapLon5: 2, at: 5 })
    await store.upsertOrphan({ placeId: 'wish', reason: 'removed', sinceDataVersion: 'v1', candidateId: null, dismissed: 0, snapName: 'FromOrphan', snapLayer: 'l', snapLat5: 1, snapLon5: 2, at: 5 })
    const all = await store.listTracked(500, 0)
    expect(all.map((t) => [t.placeId, t.snapName])).toEqual([
      ['both', 'FromVisited'],
      ['orph', 'O'],
      ['wish', 'W'],
    ])
    expect((await store.listTracked(2, 0)).map((t) => t.placeId)).toEqual(['both', 'orph'])
    expect((await store.listTracked(2, 2)).map((t) => t.placeId)).toEqual(['wish'])
  })

  it('AU-USR-31 refreshSnapshot changes the snapshot columns and nothing else, dirty included [REQ-05][REQ-09]', async () => {
    await store.setVisited(snap('a', 'Old', 'rocks', 1, 2), '2026-01-01', 'local', 7)
    await store.markVisitedPushed(['a'], 100)
    await store.refreshSnapshot('a', snap('a', 'New', 'caves', 3, 4))
    expect(await db.all('SELECT * FROM visited LIMIT 5')).toMatchObject([{ place_id: 'a', snap_name: 'New', snap_layer: 'caves', snap_lat5: 3, snap_lon5: 4, dirty: 0, updated_at: 7 }])
  })

  it('AU-USR-32 relink moves visited and wishlist to the new id with its snapshot, tombstones the old, records the link, drops the orphan and the status cache [REQ-05][REQ-09]', async () => {
    await store.setVisited(snap('old', 'Old'), '2026-10-01', 'notification', 1)
    await store.setWishlist(snap('old', 'Old'), '2026-09-01', 1)
    await store.markVisitedPushed(['old'], 10)
    await store.markWishlistPushed(['old'], 10)
    await store.upsertOrphan({ placeId: 'old', reason: 'removed', sinceDataVersion: 'v1', candidateId: null, dismissed: 0, snapName: 'Old', snapLayer: 'rocks', snapLat5: 1, snapLon5: 2, at: 5 })
    await store.putStatus([
      { placeId: 'old', body: '{}', fetchedAt: 1 },
      { placeId: 'new', body: '{}', fetchedAt: 1 },
      { placeId: 'other', body: '{}', fetchedAt: 1 },
    ])
    await store.relink('old', 'new', snap('new', 'New', 'caves', 8, 9), 'auto', true, 'v2', 500)
    expect(await db.all('SELECT * FROM visited ORDER BY place_id LIMIT 5')).toEqual([
      { place_id: 'new', visited_on: '2026-10-01', snap_name: 'New', snap_layer: 'caves', snap_lat5: 8, snap_lon5: 9, source: 'notification', updated_at: 500, removed: 0, dirty: 1, writer: null, account: null },
      { place_id: 'old', visited_on: '2026-10-01', snap_name: 'Old', snap_layer: 'rocks', snap_lat5: 5100000, snap_lon5: -100000, source: 'notification', updated_at: 500, removed: 1, dirty: 1, writer: null, account: null },
    ])
    expect(await store.wishlistIds()).toEqual(new Set(['new']))
    expect(await store.listLinks(10)).toEqual([{ oldId: 'old', newId: 'new', how: 'auto', needsConfirm: 1, dataVersion: 'v2', at: 500 }])
    expect(await store.listOrphans({ includeDismissed: true })).toEqual([])
    expect([...(await store.getStatus(['old', 'new', 'other'])).keys()]).toEqual(['other'])
  })

  it('AU-USR-67 what was logged under an id the place had before is listed with the place, and not on the strength of a link that waits for a yes [REQ-05][REQ-09]', async () => {
    const visit = (clientId: string, placeId: string) =>
      store.insertReport({ clientId, placeId, state: 'sent', createdAt: 1, body: '{}', snapName: 'Old', snapLayer: 'rocks', snapLat5: 1, snapLon5: 2 })
    await visit('r1', 'old')
    await visit('r2', 'other')
    await visit('r3', 'maybe')
    await store.insertMyPhoto({ clientId: 'p1', account: 'A', reportClientId: null, placeId: 'old', placeSnapshot: '{}', file: null, record: null, sha256: null, state: 'sent', createdAt: 1 })
    await store.insertMyComment({ clientId: 'c1', account: 'A', state: 'sent', body: '{}', placeId: 'old', placeSnapshot: '{}', text: 'x', credit: 'A', day: '2026-12-20', createdAt: 1 })
    const now = 'mss-ch_chwa03'
    await store.relink('old', now, snap(now, 'Milestone, A660'), 'alias', false, 'v2', 50)
    await store.relink('maybe', now, snap(now, 'Milestone, A660'), 'auto', true, 'v2', 50)
    const at = async (placeId: string) => [
      (await store.listReports({ placeId, limit: 5 })).map((r) => r.clientId),
      (await store.listMyPhotos({ placeId, limit: 5 })).map((r) => r.clientId),
      (await store.listMyComments({ placeId, limit: 5 })).map((r) => r.clientId),
    ]
    expect(await at(now)).toEqual([['r1'], ['p1'], ['c1']])
    expect(await at('old')).toEqual([['r1'], ['p1'], ['c1']])
    expect(await at('other')).toEqual([['r2'], [], []])
    await store.confirmLink('maybe')
    expect((await at(now))[0]).toEqual(['r1', 'r3'])
  })

  it('AU-USR-33 relink onto an id that is already saved keeps the earlier date and one live row [REQ-05][REQ-09]', async () => {
    await store.setVisited(snap('old'), '2026-10-01', 'local', 1)
    await store.setVisited(snap('new', 'New'), '2026-11-15', 'local', 1)
    await store.relink('old', 'new', snap('new', 'New'), 'alias', false, 'v2', 50)
    expect(await store.visitedIds()).toEqual(new Set(['new']))
    expect((await store.visitedPage(5, 0))[0]).toMatchObject({ placeId: 'new', visitedOn: '2026-10-01', dirty: 1, updatedAt: 50 })
    await store.setVisited(snap('x'), '2026-11-01', 'local', 1)
    await store.setVisited(snap('y'), '2026-10-01', 'local', 1)
    await store.relink('x', 'y', snap('y'), 'auto', false, 'v2', 60)
    expect((await store.visitedPage(5, 0)).find((r) => r.placeId === 'y')!.visitedOn).toBe('2026-10-01')
  })

  it('AU-USR-34 relink is one transaction: a failure part way changes nothing [REQ-05][REQ-09]', async () => {
    await store.setVisited(snap('old'), '2026-10-01', 'local', 1)
    const broken = await openUserStore(failing(db, 'INSERT OR REPLACE INTO place_links'), 1)
    await expect(broken.relink('old', 'new', snap('new'), 'auto', false, 'v2', 9)).rejects.toThrow('disk full')
    expect(await db.all('SELECT place_id, removed, dirty, updated_at FROM visited LIMIT 5')).toEqual([{ place_id: 'old', removed: 0, dirty: 1, updated_at: 1 }])
    expect(await store.listLinks(5)).toEqual([])
  })

  it('AU-USR-35 orphans: upsert keeps its fields, dismissed hides from the notice list only, confirmLink marks it confirmed [REQ-05][REQ-09]', async () => {
    const o = { placeId: 'o', reason: 'reused', sinceDataVersion: 'v1', candidateId: null, dismissed: 0 as const, snapName: 'N', snapLayer: 'l', snapLat5: 1, snapLon5: 2, at: 5 }
    await store.upsertOrphan(o)
    await store.upsertOrphan({ ...o, placeId: 'p', at: 6 })
    expect((await store.listOrphans({ includeDismissed: false })).map((x) => x.placeId)).toEqual(['p', 'o'])
    await store.dismissOrphan('o')
    expect((await store.listOrphans({ includeDismissed: false })).map((x) => x.placeId)).toEqual(['p'])
    expect((await store.listOrphans({ includeDismissed: true })).find((x) => x.placeId === 'o')).toEqual({ ...o, dismissed: 1 })
    await store.deleteOrphan('o')
    expect((await store.listOrphans({ includeDismissed: true })).map((x) => x.placeId)).toEqual(['p'])
    await store.relink('a', 'b', snap('b'), 'auto', true, 'v', 1)
    await store.confirmLink('a')
    expect(await store.listLinks(5)).toMatchObject([{ oldId: 'a', how: 'confirmed', needsConfirm: 0 }])
  })

  it('AU-USR-36 reconcile never touches reports, outbox, alert history or the status cache of other places [REQ-05][REQ-09]', async () => {
    await store.insertReport({ clientId: 'r', placeId: 'old', state: 'queued', createdAt: 1, body: '{}', snapName: 'Old', snapLayer: 'rocks', snapLat5: 1, snapLon5: 2 })
    await store.appendAlertEvents([{ eventId: 'e', placeId: 'old', at: 1, kind: 'shown', snapName: 'Old', snapLayer: 'l', dataVersion: 'v1', body: null }])
    await store.setVisited(snap('old'), '2026-10-01', 'local', 1)
    const before = JSON.stringify([await db.all('SELECT * FROM reports LIMIT 9'), await db.all('SELECT * FROM alert_history LIMIT 9')])
    await store.relink('old', 'new', snap('new'), 'auto', false, 'v2', 9)
    await store.upsertOrphan({ placeId: 'z', reason: 'removed', sinceDataVersion: 'v', candidateId: null, dismissed: 0, snapName: 'Z', snapLayer: 'l', snapLat5: 1, snapLon5: 2, at: 1 })
    expect(JSON.stringify([await db.all('SELECT * FROM reports LIMIT 9'), await db.all('SELECT * FROM alert_history LIMIT 9')])).toBe(before)
  })
})

describe('UserStore: export', () => {
  it('AU-USR-40 exportAll gives live visited and wishlist, every report and every setting, in pages past 500 rows [REQ-14]', async () => {
    for (let i = 0; i < 620; i++) await store.setWishlist(snap(`w${String(i).padStart(4, '0')}`), '2026-01-01', i)
    await store.setVisited(snap('v1'), '2026-01-01', 'local', 1)
    await store.setVisited(snap('v2'), '2026-01-01', 'local', 1)
    await store.clearVisited('v2', 2)
    await store.insertReport({ clientId: 'r', placeId: 'v1', state: 'sent', createdAt: 1, body: '{}', snapName: 'N', snapLayer: 'l', snapLat5: 1, snapLon5: 2 })
    await store.setSetting('ui.units', '"mi"')
    const out = await store.exportAll()
    expect(out.wishlist).toHaveLength(620)
    expect(out.visited.map((v) => v.placeId)).toEqual(['v1'])
    expect(out.reports.map((r) => r.clientId)).toEqual(['r'])
    expect(out.settings).toEqual({ 'ui.units': '"mi"' })
  })
})
