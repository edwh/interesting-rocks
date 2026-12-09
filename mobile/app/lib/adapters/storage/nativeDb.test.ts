import { beforeEach, describe, expect, it } from 'vitest'
import { reconcile } from '@rocks/core/data'
import type { PlaceSnap, PlacesStore, SqlDb } from '@rocks/core/ports'
import { NativeOpenError, openNativeDb } from './nativeDb'
import { openPlacesStore } from './places'
import { RowLimit, SqlRuleViolation } from './sqlWasm'
import { buildFixture } from './testing/fixtures'
import { FakeSqlitePlugin } from './testing/fakePlugin'
import { loadSqliteForTests } from './testing/loadSqlite'
import { openUserStore } from './user'

let plugin: FakeSqlitePlugin
beforeEach(async () => {
  plugin = new FakeSqlitePlugin(await loadSqliteForTests())
})

describe('the native adapter against a fake plugin that enforces data.md section 9', () => {
  it('AU-NAT-01 opening checks the connections first, then creates the connection with the fixed arguments, then opens it [REQ-05]', async () => {
    await openNativeDb(plugin, 'me', false)
    expect(plugin.log.map((c) => c.op)).toEqual(['checkConnectionsConsistency', 'createConnection', 'open'])
    expect(plugin.log[1]).toMatchObject({ name: 'me', params: [false, 'no-encryption', 1, false] })
    plugin.install('places_x', buildFixture('v1').db)
    plugin.log.length = 0
    await openNativeDb(plugin, 'places_x', true)
    expect(plugin.log[1]).toMatchObject({ name: 'places_x', params: [false, 'no-encryption', 1, true] })
  })

  it('AU-NAT-02 an error from checkConnectionsConsistency is ignored [REQ-05]', async () => {
    plugin.consistencyError = new Error('nothing to check')
    const db = await openNativeDb(plugin, 'me', false)
    expect(await db.all('SELECT 1 AS one LIMIT 1')).toEqual([{ one: 1 }])
  })

  it('AU-NAT-03 after a WebView reload the native side still holds the connection: the check first makes the open succeed, and without it the fake refuses [REQ-05]', async () => {
    await openNativeDb(plugin, 'me', false)
    plugin.simulateWebViewReload()
    const again = await openNativeDb(plugin, 'me', false)
    expect(await again.all('SELECT 1 AS one LIMIT 1')).toEqual([{ one: 1 }])
    // the negative control: a facade that skips the check meets "already exists"
    plugin.simulateWebViewReload()
    const naive = { createConnection: plugin.createConnection.bind(plugin) }
    await expect(naive.createConnection('me', false, 'no-encryption', 1, false)).rejects.toThrow(/already exists/)
    plugin.simulateWebViewReload()
    await plugin.checkConnectionsConsistency()
    await expect(naive.createConnection('me', false, 'no-encryption', 1, false)).resolves.toBeDefined()
  })

  it('AU-NAT-04 a connection that cannot be created is a NativeOpenError naming it [REQ-05]', async () => {
    await openNativeDb(plugin, 'me', false)
    await expect(openNativeDb({ ...plugin, checkConnectionsConsistency: async () => ({}), createConnection: plugin.createConnection.bind(plugin), closeConnection: plugin.closeConnection.bind(plugin) }, 'me', false)).rejects.toBeInstanceOf(NativeOpenError)
  })

  it('AU-NAT-05 the adapter refuses a call that breaks a rule before it reaches the plugin [REQ-05]', async () => {
    const db = await openNativeDb(plugin, 'me', false)
    await db.exec('CREATE TABLE t(a INTEGER PRIMARY KEY, b TEXT)')
    const sent = plugin.log.length
    const bad: Array<() => Promise<unknown>> = [
      () => db.run('INSERT INTO t(a) VALUES (1); INSERT INTO t(a) VALUES (2)'),
      () => db.run('INSERT INTO t(a) VALUES (?) RETURNING a', [1]),
      () => db.run('INSERT INTO t(a) VALUES (?) ON CONFLICT(a) DO NOTHING', [1]),
      () => db.all('WITH x AS (SELECT 1 AS y) SELECT y FROM x'),
      () => db.run("INSERT INTO t(a, b) VALUES (?, 'x')", [1]),
      () => db.all('SELECT 1 LIMIT 1', new Array(501).fill(0)),
    ]
    for (const call of bad) await expect(call()).rejects.toBeInstanceOf(SqlRuleViolation)
    expect(plugin.log.length).toBe(sent)
  })

  it('AU-NAT-06 the fake itself refuses what the real plugin mangles, so a bug in the adapter would still be caught [REQ-05]', async () => {
    const conn = await plugin.createConnection('raw', false, 'no-encryption', 1, false)
    await conn.open()
    await expect(conn.execute('CREATE TABLE a(x); CREATE TABLE b(x)', false)).rejects.toThrow(/one-statement/)
    await conn.execute('CREATE TABLE a(x INTEGER PRIMARY KEY)', false)
    await expect(conn.run('INSERT INTO a(x) VALUES (?)', [1], true)).rejects.toThrow(/transaction flag/)
    await expect(conn.run('INSERT INTO a(x) VALUES (?)', [1])).rejects.toThrow(/transaction flag/)
    await expect(conn.run('INSERT INTO a(x) VALUES (?) RETURNING x', [1], false)).rejects.toThrow(/no-returning/)
    await expect(conn.query('SELECT x FROM a WHERE x IN (SELECT 1) ; SELECT 2')).rejects.toThrow(/one-statement/)
    await expect(conn.query("SELECT x FROM a WHERE x = 'a'")).rejects.toThrow(/bound-values/)
    await expect(conn.query('WITH q AS (SELECT 1) SELECT * FROM q')).rejects.toThrow(/no-cte/)
    await expect(conn.query('SELECT 1', new Array(501).fill(1))).rejects.toThrow(/max-params/)
  })

  it('AU-NAT-07 a result with values undefined is empty, and the iOS column-names row is not data [REQ-05]', async () => {
    const db = await openNativeDb(plugin, 'me', false)
    await db.exec('CREATE TABLE t(a INTEGER)')
    expect(await db.all('SELECT a FROM t LIMIT 5')).toEqual([])
    const fake = {
      checkConnectionsConsistency: async () => ({}),
      closeConnection: async () => ({}),
      createConnection: async () => ({
        open: async () => ({}),
        close: async () => ({}),
        query: async () => ({ values: [{ ios_columns: ['a'] }, { a: 1 }] }),
        run: async () => ({}),
        execute: async () => ({}),
        beginTransaction: async () => ({}),
        commitTransaction: async () => ({}),
        rollbackTransaction: async () => ({}),
      }),
    }
    const iosish = await openNativeDb(fake, 'x', false)
    expect(await iosish.all('SELECT a FROM t LIMIT 5')).toEqual([{ a: 1 }])
    expect(await iosish.run('UPDATE t SET a = ?', [1])).toEqual({ changes: 0 })
  })

  it('AU-NAT-08 more than 5,000 rows is a RowLimit [REQ-05]', async () => {
    const rows = Array.from({ length: 5002 }, (_, i) => ({ a: i }))
    const fake = {
      checkConnectionsConsistency: async () => ({}),
      closeConnection: async () => ({}),
      createConnection: async () => ({
        open: async () => ({}),
        close: async () => ({}),
        query: async () => ({ values: rows }),
        run: async () => ({}),
        execute: async () => ({}),
        beginTransaction: async () => ({}),
        commitTransaction: async () => ({}),
        rollbackTransaction: async () => ({}),
      }),
    }
    const db = await openNativeDb(fake, 'x', false)
    await expect(db.all('SELECT a FROM t')).rejects.toBeInstanceOf(RowLimit)
  })

  it('AU-NAT-09 transactions use the plugin begin, commit and rollback calls, the run flag false, and one runs at a time [REQ-05]', async () => {
    const db = await openNativeDb(plugin, 'me', false)
    await db.exec('CREATE TABLE t(a INTEGER)')
    plugin.log.length = 0
    const first = db.transaction(async (tx) => {
      await tx.run('INSERT INTO t(a) VALUES (?)', [1])
      await new Promise<void>((r) => queueMicrotask(r))
      await tx.run('INSERT INTO t(a) VALUES (?)', [2])
    })
    const second = db.transaction(async (tx) => {
      await tx.run('INSERT INTO t(a) VALUES (?)', [3])
      throw new Error('stop')
    })
    await first
    await expect(second).rejects.toThrow('stop')
    expect(plugin.log.map((c) => c.op)).toEqual(['begin', 'run', 'run', 'commit', 'begin', 'run', 'rollback'])
    expect(plugin.log.filter((c) => c.op === 'run').every((c) => c.flag === false)).toBe(true)
    expect(await db.all('SELECT a FROM t ORDER BY a LIMIT 9')).toEqual([{ a: 1 }, { a: 2 }])
  })

  it('AU-NAT-09b a COMMIT that fails is rolled back, so the next transaction and the plain writes still work (data-integrity F4) [REQ-05][REQ-09]', async () => {
    const db = await openNativeDb(plugin, 'me', false)
    await db.exec('CREATE TABLE t(a INTEGER)')
    plugin.failNextCommit = new Error('disk full')
    await expect(db.transaction(async (tx) => void (await tx.run('INSERT INTO t(a) VALUES (?)', [1])))).rejects.toThrow('disk full')
    // The failed transaction left nothing behind and the connection is not inside it any more.
    await db.transaction(async (tx) => void (await tx.run('INSERT INTO t(a) VALUES (?)', [2])))
    await db.run('INSERT INTO t(a) VALUES (?)', [3])
    expect(await db.all('SELECT a FROM t ORDER BY a LIMIT 9')).toEqual([{ a: 2 }, { a: 3 }])
  })

  it('AU-NAT-10 the read-only places database takes no transaction and no write [REQ-05]', async () => {
    plugin.install('places_x', buildFixture('v1').db)
    const db = await openNativeDb(plugin, 'places_x', true)
    await expect(db.transaction(async () => 1)).rejects.toThrow(/read-only/)
    await expect(db.run('DELETE FROM places WHERE n = ?', [1])).rejects.toThrow(/read-only/)
    expect(plugin.log.some((c) => c.op === 'begin')).toBe(false)
  })

  it('AU-NAT-11 close closes the connection and then the plugin entry, and later calls are refused [REQ-05]', async () => {
    const db = await openNativeDb(plugin, 'me', false)
    await db.close()
    expect(plugin.log.slice(-2).map((c) => c.op)).toEqual(['close', 'closeConnection'])
    await expect(db.all('SELECT 1 LIMIT 1')).rejects.toThrow(/closed/)
    // and it can be opened again
    expect(await (await openNativeDb(plugin, 'me', false)).all('SELECT 1 AS one LIMIT 1')).toEqual([{ one: 1 }])
  })

  it('AU-NAT-12 a null parameter binds NULL through the plugin as it does in sqlite-wasm (rule 12, to be confirmed on the emulator) [REQ-05]', async () => {
    const db = await openNativeDb(plugin, 'me', false)
    await db.exec('CREATE TABLE t(a INTEGER, b TEXT)')
    await db.run('INSERT INTO t(a, b) VALUES (?, ?)', [1, null])
    expect(await db.all('SELECT a FROM t WHERE b IS ? LIMIT 5', [null])).toEqual([{ a: 1 }])
  })
})

describe('the stores through the native adapter and the rule-enforcing fake', () => {
  async function stores() {
    const fx = buildFixture('v1')
    plugin.install('places_v1', fx.db)
    const placesDb = await openNativeDb(plugin, 'places_v1', true)
    const places = await openPlacesStore(placesDb, { contentHash: fx.manifest.contentHash, places: fx.manifest.counts.places })
    const userDb = await openNativeDb(plugin, 'me', false)
    const user = await openUserStore(userDb, 5)
    return { places, user, userDb }
  }

  it('AU-NAT-20 every PlacesStore query answers the same as on sqlite-wasm, with no rule broken [REQ-03][REQ-04][REQ-06]', async () => {
    const { places } = await stores()
    const direct = await openPlacesStore(
      (await import('./sqlWasm')).openWasmDb(await loadSqliteForTests(), { bytes: buildFixture('v1').db, readOnly: true, strict: true }),
    )
    const box = { la0: 5000000, la1: 5800000, lo0: -800000, lo1: 100000 }
    expect(await places.box(box, { tier1Only: true }, 50)).toEqual(await direct.box(box, { tier1Only: true }, 50))
    expect(await places.countBox(box, {})).toBe(await direct.countBox(box, {}))
    const c = { lat5: 5150740, lon5: -12780 }
    expect(await places.nearest(c, 20, {})).toEqual(await direct.nearest(c, 20, {}))
    expect(await places.within(c, 50000, 100)).toEqual(await direct.within(c, 50000, 100))
    for (const text of ['stone', 'angel north', 'the']) {
      const q = { text, scope: 'everything' as const, cap: 100 }
      expect(await places.search(q)).toEqual(await direct.search(q))
      expect(await places.countSearch(q)).toBe(await direct.countSearch(q))
    }
    const ids = (await direct.box(box, {}, 600)).rows.map((r) => r.id)
    expect(await places.byIds(ids)).toEqual(await direct.byIds(ids))
    const first = (await direct.box(box, {}, 5)).rows[0]!
    expect(await places.card(first.n)).toEqual(await direct.card(first.n))
  })

  it('AU-NAT-21 every UserStore function runs through the plugin rules: marks, push, reports, status, alerts, relink, export [REQ-09]', async () => {
    const { user } = await stores()
    const snap = (id: string): PlaceSnap => ({ placeId: id, name: id, layer: 'rocks', lat5: 5100000, lon5: -100000 })
    await user.setVisited(snap('a'), '2026-11-01', 'local', 1)
    await user.setWishlist(snap('b'), '2026-11-01', 1)
    await user.clearVisited('a', 2)
    await user.markVisitedPushed(['a'], 5)
    await user.insertReport({ clientId: 'r', placeId: 'a', state: 'queued', createdAt: 1, body: '{}', snapName: 'a', snapLayer: 'l', snapLat5: 1, snapLon5: 2 })
    await user.updateReport('r', { attempts: 1, nextAttemptAt: null }, 3)
    await user.putStatus([{ placeId: 'a', body: '{}', fetchedAt: 1 }])
    await user.pruneStatus(0)
    await user.appendAlertEvents([{ eventId: 'e', placeId: 'a', at: 1, kind: 'shown', snapName: 'a', snapLayer: 'l', dataVersion: null, body: null }])
    await user.setSetting('x.y', '1')
    expect(await user.settingsWithPrefix('x.')).toEqual({ 'x.y': '1' })
    await user.setWishlist(snap('c'), '2026-11-01', 6)
    await user.relink('c', 'd', snap('d'), 'auto', true, 'v', 7)
    expect((await user.listTracked(10, 0)).map((t) => t.placeId)).toEqual(['b', 'd'])
    expect((await user.exportAll()).reports).toHaveLength(1)
    expect(await user.dueReports(10, 5)).toHaveLength(1)
  })

  it('AU-NAT-22 reconciliation v1 to v2 runs through the plugin rules and gives the same outcome [REQ-05][REQ-09]', async () => {
    const { places: v1, user } = await stores()
    const fx2 = buildFixture('v2')
    plugin.install('places_v2', fx2.db)
    const v2Db: SqlDb = await openNativeDb(plugin, 'places_v2', true)
    const v2: PlacesStore = await openPlacesStore(v2Db, { contentHash: fx2.manifest.contentHash, places: fx2.manifest.counts.places })
    const ids = ['wd-q122219667', 'wd-q136454682', 'gcr-2409', 'wd-q18159614', 'osm-n2271607034', 'osm-n11910067712', 'artwork-wd-q6189579-41']
    for (const row of await v1.byIds(ids)) await user.setVisited({ placeId: row.id, name: row.name, layer: v1.info.layers[row.layer]!.key, lat5: row.lat5, lon5: row.lon5 }, '2026-11-02', 'local', 1)
    const s = await reconcile(v2, user, { dataVersion: 'v2', now: 9 })
    expect(s).toMatchObject({ same: 2, refreshed: 2, relinked: 4, needsConfirm: 1, orphaned: 1 })
    expect(await user.getSetting('data.reconciled')).toBe('v2')
  })

  it('AU-NAT-23 two databases opened at the same time both open: the check of the second must not close the first before it is opened [REQ-05][REQ-09]', async () => {
    plugin.install('places_x', buildFixture('v1').db)
    const user = openNativeDb(plugin, 'me', false)
    // the places database starts opening just after the user database's connection was created, as boot does
    while (!plugin.log.some((c) => c.op === 'createConnection' && c.name === 'me')) await Promise.resolve()
    const places = openNativeDb(plugin, 'places_x', true)
    const [u, p] = await Promise.all([user, places])
    expect(await u.all('SELECT 1 AS one LIMIT 1')).toEqual([{ one: 1 }])
    expect(await p.all('SELECT count(*) AS c FROM places LIMIT 1')).toEqual([{ c: 267 }])
  })
})
