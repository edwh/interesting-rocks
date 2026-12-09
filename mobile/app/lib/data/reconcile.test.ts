/// <reference types="node" />
// The scenarios of data.md 7.4 on real SQLite: fixture v1 installed, the person saves places, v2 arrives. The pure
// algorithm is tested in core/src/data/reconcile.test.ts on in-memory stand-ins; this proves the same outcomes through
// the real PlacesStore and UserStore.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { reconcile } from '@rocks/core/data'
import type { PlaceSnap, PlacesStore, SqlDb, UserStore } from '@rocks/core/ports'
import { openPlacesStore } from '../adapters/storage/places'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { buildFixture } from '../adapters/storage/testing/fixtures'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'

const roles = (v: 'v1' | 'v2'): Record<string, { id: string }> =>
  JSON.parse(readFileSync(path.resolve(process.cwd(), `../core/fixtures/places/${v}/roles.json`), 'utf8'))
const R1 = roles('v1')
const R2 = roles('v2')
const CTX = { dataVersion: 'v2-test', now: 777 }

let v1: PlacesStore
let v2: PlacesStore
let userDb: SqlDb
let user: UserStore

async function openStore(version: 'v1' | 'v2'): Promise<PlacesStore> {
  const fx = buildFixture(version)
  const db = openWasmDb(await loadSqliteForTests(), { bytes: fx.db, readOnly: true, strict: true })
  return openPlacesStore(db, { contentHash: fx.manifest.contentHash, places: fx.manifest.counts.places })
}

async function snapFromV1(id: string): Promise<PlaceSnap> {
  const row = (await v1.byIds([id]))[0]!
  return { placeId: id, name: row.name, layer: v1.info.layers[row.layer]!.key, lat5: row.lat5, lon5: row.lon5 }
}

beforeAll(async () => {
  v1 = await openStore('v1')
  v2 = await openStore('v2')
})

async function person(...roleNames: string[]): Promise<void> {
  userDb = openWasmDb(await loadSqliteForTests(), { strict: true })
  user = await openUserStore(userDb, 1)
  for (const r of roleNames) await user.setVisited(await snapFromV1(R1[r]!.id), '2026-11-02', 'local', 1)
}
const live = async () => (await userDb.all('SELECT place_id, visited_on, snap_name, snap_lat5, removed, dirty FROM visited ORDER BY place_id LIMIT 100')).map((r) => ({ ...r }))

describe('reconciliation through the real stores, fixture v1 to v2', () => {
  it('AU-RCI-01 RC-01 and RC-13: an unchanged place and an added place change nothing, the reconciled version is recorded [REQ-05][REQ-09]', async () => {
    await person('angelOfTheNorth')
    const before = await live()
    const s = await reconcile(v2, user, CTX)
    expect(s).toEqual({ same: 1, refreshed: 0, relinked: 0, needsConfirm: 0, orphaned: 0, resolved: 0 })
    expect(await live()).toEqual(before)
    expect(await user.getSetting('data.reconciled')).toBe('v2-test')
  })

  it('AU-RCI-02 RC-02 to RC-04: moved 20 m, moved 200 m and renamed are the same place with the snapshot refreshed and dirty untouched [REQ-05][REQ-09]', async () => {
    await person('moved20', 'moved200', 'renamed')
    await user.markVisitedPushed([R1.moved20!.id, R1.moved200!.id, R1.renamed!.id], 100)
    const s = await reconcile(v2, user, CTX)
    expect(s).toMatchObject({ same: 3, refreshed: 3, relinked: 0, orphaned: 0 })
    for (const role of ['moved20', 'moved200', 'renamed']) {
      const now = (await v2.byIds([R1[role]!.id]))[0]!
      const row = (await live()).find((r) => r.place_id === R1[role]!.id)!
      expect(row.snap_name, role).toBe(now.name)
      expect(row.snap_lat5, role).toBe(now.lat5)
      expect(row.dirty, role).toBe(0)
    }
  })

  it('AU-RCI-03 RC-05: the id now names another stop 189 m away, the original is under a new id: relinked auto [REQ-05][REQ-09]', async () => {
    await person('charmTrail1')
    const s = await reconcile(v2, user, CTX)
    expect(s).toMatchObject({ relinked: 1, needsConfirm: 0, orphaned: 0 })
    expect(await user.listLinks(5)).toMatchObject([{ oldId: R1.charmTrail1!.id, newId: R2.reusedOriginal!.id, how: 'auto', needsConfirm: 0 }])
    expect((await live()).map((r) => [r.place_id, r.removed])).toEqual([[R2.reusedOriginal!.id, 0], [R1.charmTrail1!.id, 1]].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)))
  })

  it('AU-RCI-04 RC-07, RC-08, RC-09, RC-10: removed alone, with a twin, with two candidates, and moved by alias [REQ-05][REQ-09]', async () => {
    await person('removedAlone', 'artworkAlsoWriters1', 'removedTwoCandidates', 'layerMoved')
    const s = await reconcile(v2, user, CTX)
    expect(s).toMatchObject({ relinked: 3, needsConfirm: 1, orphaned: 1 })
    const links = Object.fromEntries((await user.listLinks(10)).map((l) => [l.oldId, l]))
    expect(links[R1.artworkAlsoWriters1!.id]).toMatchObject({ newId: R2.twin!.id, how: 'auto', needsConfirm: 0 })
    expect(links[R1.removedTwoCandidates!.id]).toMatchObject({ newId: R2.candidateNear!.id, how: 'auto', needsConfirm: 1 })
    expect(links[R1.layerMoved!.id]).toMatchObject({ newId: R2.layerMovedTo!.id, how: 'alias', needsConfirm: 0 })
    expect(await user.listOrphans({ includeDismissed: true })).toMatchObject([{ placeId: R1.removedAlone!.id, reason: 'removed', candidateId: null, sinceDataVersion: 'v2-test' }])
    // the moved-layer place carries the new layer key in its snapshot
    expect((await userDb.all('SELECT snap_layer FROM visited WHERE place_id = ? LIMIT 1', [R2.layerMovedTo!.id]))[0]).toEqual({ snap_layer: 'caves' })
  })

  it('AU-RCI-05 RC-11: an orphan whose id comes back (v1 installed after v2) is resolved and its row deleted [REQ-05][REQ-09]', async () => {
    await person('removedAlone')
    await reconcile(v2, user, CTX)
    expect(await user.listOrphans({ includeDismissed: true })).toHaveLength(1)
    const s = await reconcile(v1, user, { dataVersion: 'v1-test', now: 800 })
    expect(s.resolved).toBe(1)
    expect(await user.listOrphans({ includeDismissed: true })).toEqual([])
  })

  it('AU-RCI-06 RC-12: old and new id both visited: one live row under the new id with the earlier date, the old tombstoned [REQ-05][REQ-09]', async () => {
    await person('layerMoved')
    await user.setVisited({ placeId: R2.layerMovedTo!.id, name: "Bunyan's Oak", layer: 'caves', lat5: 1, lon5: 2 }, '2026-12-01', 'local', 5)
    await reconcile(v2, user, CTX)
    const rows = await live()
    const newRow = rows.find((r) => r.place_id === R2.layerMovedTo!.id)!
    expect(newRow).toMatchObject({ visited_on: '2026-11-02', removed: 0, dirty: 1 })
    expect(rows.find((r) => r.place_id === R1.layerMoved!.id)).toMatchObject({ removed: 1, dirty: 1 })
  })

  it('AU-RCI-07 RC-14: a queued report on a removed id is unchanged [REQ-05][REQ-09]', async () => {
    await person('removedAlone')
    await user.insertReport({ clientId: 'rep', placeId: R1.removedAlone!.id, state: 'queued', createdAt: 5, body: '{"x":1}', snapName: 'S', snapLayer: 'rocks', snapLat5: 1, snapLon5: 2 })
    const before = await userDb.all('SELECT * FROM reports LIMIT 5')
    await reconcile(v2, user, CTX)
    expect(await userDb.all('SELECT * FROM reports LIMIT 5')).toEqual(before)
  })

  it('AU-RCI-08 RC-15: running twice changes nothing in the database [REQ-05][REQ-09]', async () => {
    await person('moved20', 'moved200', 'renamed', 'charmTrail1', 'removedAlone', 'artworkAlsoWriters1', 'removedTwoCandidates', 'layerMoved')
    await reconcile(v2, user, CTX)
    const dump = async () => JSON.stringify(await Promise.all(['visited', 'wishlist', 'orphans', 'place_links', 'settings'].map((t) => userDb.all(`SELECT * FROM ${t} ORDER BY 1 LIMIT 500`))))
    const first = await dump()
    const s = await reconcile(v2, user, { dataVersion: CTX.dataVersion, now: 99999 })
    expect(await dump()).toBe(first)
    expect(s).toMatchObject({ refreshed: 0, relinked: 0, orphaned: 0, resolved: 0 })
  })

  it('AU-RCI-09 RC-16: 1,300 tracked ids are looked up in chunks of at most 500 parameters [REQ-05][REQ-09]', async () => {
    await person()
    await userDb.transaction(async (tx) => {
      for (let i = 0; i < 1300; i++) {
        await tx.run('INSERT INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [`gone-${i}`, '2026-01-01', `Gone ${i}`, 'rocks', 5000000 + i * 10, -100000, 1])
      }
    })
    const seen: number[] = []
    const spy: PlacesStore = Object.create(v2, {
      byIds: { value: (ids: readonly string[]) => (seen.push(ids.length), v2.byIds(ids)) },
    })
    const s = await reconcile(spy, user, CTX)
    expect(s.orphaned).toBe(1300)
    expect(Math.max(...seen)).toBeLessThanOrEqual(500)
    expect(seen.length).toBeGreaterThanOrEqual(3)
    expect((await user.listOrphans({ includeDismissed: true })).length).toBe(1300)
  })
})
