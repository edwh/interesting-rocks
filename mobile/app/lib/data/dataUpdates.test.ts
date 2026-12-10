// The data service's part in updates over the network (data.md 7 and 11, ux.md S-19): when it may download, what the
// person is told after a switch, the places that left the map and what the person can do with them, an interrupted
// install or reconcile, and the size of what is on the phone. Real browser storage and the real update machine over
// fixture v1 and v2; the network is a fetch over maps of bytes.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { UserStore } from '@rocks/core/ports'
import { createBrowserStorage } from '../adapters/storage/browser'
import { openIdbFileStore } from '../adapters/storage/fileStore'
import { placesKey } from '../adapters/storage/webInstaller'
import type { FetchLike } from '../adapters/storage/webInstaller'
import { FakeIdbFactory } from '../adapters/storage/testing/fakeIdb'
import type { BuiltFixture } from '../adapters/storage/testing/fixtures'
import { buildFixture } from '../adapters/storage/testing/fixtures'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { DataService, newLayerNames } from './dataService'
import type { UpdateNotice } from './dataService'

const SITE = 'http://site.test/'
const DATA = 'https://data.test/data/'
const v1 = buildFixture('v1')
const v2 = buildFixture('v2')
const DAY = 24 * 3600 * 1000

type Files = Record<string, () => Uint8Array | string | null>
function host(base: string, fx: BuiltFixture): Files {
  return {
    [`${base}manifest.json`]: () => fx.manifestText,
    [`${base}${fx.manifest.db.file}`]: () => fx.dbGz,
    [`${base}${fx.manifest.points.file}`]: () => fx.pointsGz,
  }
}

interface Net {
  log: string[]
  /** While set, a data file request waits until it is resolved or the request is aborted. */
  hold: Promise<void> | null
}

function fetcher(maps: Files[], net: Net): FetchLike {
  return async (url, init) => {
    net.log.push(url)
    if (net.hold !== null && !url.endsWith('manifest.json') && url.startsWith(DATA)) {
      const signal = init?.signal
      await new Promise<void>((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')))
        void net.hold!.then(resolve)
      })
    }
    for (const m of maps) {
      const f = m[url]?.()
      if (f === undefined || f === null) continue
      const bytes = typeof f === 'string' ? new TextEncoder().encode(f) : f.slice()
      return { status: 200, ok: true, arrayBuffer: async () => bytes.buffer as ArrayBuffer, text: async () => new TextDecoder().decode(bytes) }
    }
    return { status: 404, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
  }
}

interface Setup {
  idb?: FakeIdbFactory
  bundled?: BuiltFixture
  remote?: BuiltFixture | null
  now?: number
  auto?: 'unmetered' | 'ask'
  metered?: boolean
  /** The user database, wrapped: for a relink that fails on the nth call. */
  failRelinkAt?: number
  /** Called whenever the service tells the stores something changed. */
  onChange?: () => void
}

async function start(o: Setup = {}) {
  const idb = o.idb ?? new FakeIdbFactory()
  const net: Net = { log: [], hold: null }
  const bundled = o.bundled ?? v1
  const maps = [host(`${SITE}data/snapshot/`, bundled)]
  if (o.remote !== null) maps.push(host(DATA, o.remote ?? v2))
  const clock = new FakeClock({ nowMs: o.now ?? 50 * DAY })
  const sqlite3 = await loadSqliteForTests()
  const base = createBrowserStorage({ clock, sqlite3: loadSqliteForTests, idb, fetch: fetcher(maps, net), baseUri: () => SITE, online: () => true })
  let relinks = 0
  const storage =
    o.failRelinkAt === undefined
      ? base
      : (Object.create(base, {
          openUser: {
            value: async (): Promise<UserStore> => {
              const u = await base.openUser()
              const relink = u.relink.bind(u)
              u.relink = async (...a) => {
                if (++relinks === o.failRelinkAt) throw new Error('the app was closed in the middle of the reconcile')
                return relink(...a)
              }
              return u
            },
          },
        }) as typeof base)
  const state = { auto: o.auto ?? 'unmetered', metered: o.metered ?? false }
  const notices: UpdateNotice[] = []
  const svc = new DataService({
    storage,
    installer: base.installer,
    clock,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    appVersion: '1.0.0',
    dataUrl: () => DATA,
    readBundledManifest: async () => bundled.manifestText,
    memoryUser: async () => openUserStore(openWasmDb(sqlite3, {}), clock.now()),
    onChange: () => o.onChange?.(),
    autoDownload: () => state.auto,
    meteredHint: async () => state.metered,
    onUpdated: (n) => void notices.push(n),
  })
  const [, user] = await Promise.all([svc.bootOpen(() => undefined), svc.openUser()])
  await svc.whenReconciled()
  return { svc, storage: base, idb, net, clock, user, state, notices }
}

async function until(cond: () => boolean | Promise<boolean>, turns = 4000): Promise<void> {
  for (let i = 0; i < turns; i++) {
    if (await cond()) return
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  throw new Error('until: not reached')
}

function roles(v: 'v1' | 'v2'): Record<string, { id: string; name: string; layer: string }> {
  return JSON.parse(readFileSync(path.resolve(process.cwd(), `../core/fixtures/places/${v}/roles.json`), 'utf8'))
}
const R1 = roles('v1')
const R2 = roles('v2')

/** Marks the v1 places of these roles visited, as the person would have while v1 was installed. */
async function saveRoles(t: Awaited<ReturnType<typeof start>>, names: string[], list: 'visited' | 'wishlist' = 'visited'): Promise<string[]> {
  const places = t.svc.places!
  const ids: string[] = []
  for (const role of names) {
    const id = R1[role]!.id
    const row = (await places.byIds([id]))[0]!
    const snap = { placeId: id, name: row.name, layer: places.info.layers[row.layer]!.key, lat5: row.lat5, lon5: row.lon5 }
    if (list === 'visited') await t.user.setVisited(snap, '2026-11-02', 'local', 1)
    else await t.user.setWishlist(snap, '2026-11-02', 1)
    ids.push(id)
  }
  return ids
}

const dataFiles = (t: { net: Net }) => t.net.log.filter((u) => u.startsWith(DATA) && !u.endsWith('manifest.json'))

describe('when an update may download (D-DATA-26)', () => {
  it('AU-DUP-01 on a metered connection an automatic check offers the update with its size and downloads nothing; Update now works on it [REQ-05]', async () => {
    const t = await start({ metered: true })
    await t.svc.check()
    expect(t.svc.update).toEqual({ kind: 'Available', manifest: v2.manifest, downloadBytes: v2.manifest.db.gzipBytes + v2.manifest.points.gzipBytes })
    expect(dataFiles(t)).toEqual([])
    await t.svc.download()
    expect(t.svc.places!.info.dataVersion).toBe(v2.manifest.dataVersion)
    expect(dataFiles(t)).toHaveLength(2)
  })

  it('AU-DUP-02 "Ask me first" is never downloaded to automatically, even on Wi-Fi [REQ-05]', async () => {
    const t = await start({ auto: 'ask' })
    await t.svc.check()
    expect(t.svc.update.kind).toBe('Available')
    expect(dataFiles(t)).toEqual([])
    expect(t.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
  })

  it('AU-DUP-03 "Automatically on Wi-Fi" on an unmetered connection downloads and switches by itself [REQ-05]', async () => {
    const t = await start()
    await t.svc.check()
    expect(t.svc.places!.info.dataVersion).toBe(v2.manifest.dataVersion)
    expect(t.svc.lastResult).toEqual({ kind: 'updated', dataVersion: v2.manifest.dataVersion })
  })

  it('AU-DUP-04 the connection turning metered stops an automatic download and goes back to the offer [REQ-05]', async () => {
    const t = await start()
    let release!: () => void
    t.net.hold = new Promise<void>((r) => (release = r))
    const checking = t.svc.check()
    await until(() => t.svc.update.kind === 'Staging' && dataFiles(t).length > 0)
    await t.svc.networkChanged({ online: true, type: 'cellular' })
    await checking
    release()
    expect(t.svc.update.kind).toBe('Available')
    expect(t.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
    expect((await t.storage.installer.readActive())!.current.dataVersion).toBe(v1.manifest.dataVersion)
  })

  it('AU-DUP-05 the time of the last check is readable for the once-a-day job, and null before the first [REQ-05]', async () => {
    const t = await start({ auto: 'ask' })
    expect(await t.svc.lastCheckAt()).toBeNull()
    await t.svc.check()
    expect(await t.svc.lastCheckAt()).toBe(t.clock.now())
  })
})

describe('the step after a swap of the places (new-places.md 3.4)', () => {
  it('AU-PLACE-04 an installed update runs the swap step with the new places open, before the stores are told; a failing step does not stop the swap [REQ-23][REQ-05]', async () => {
    const told: string[] = []
    let svc: DataService | null = null
    const t = await start({ onChange: () => void told.push(svc?.places?.info.dataVersion ?? '') })
    svc = t.svc
    const seen: { version: string; toldNewBefore: boolean }[] = []
    const off = t.svc.addSwapHook(async (p) => {
      seen.push({ version: p.info.dataVersion, toldNewBefore: told.includes(p.info.dataVersion) })
      expect(t.svc.places).toBe(p)
    })
    t.svc.addSwapHook(async () => {
      throw new Error('a step that fails')
    })
    await t.svc.check()
    await until(() => t.svc.places?.info.dataVersion === v2.manifest.dataVersion && t.svc.update.kind === 'Idle')
    expect(seen.map((s) => s.version)).toContain(v2.manifest.dataVersion)
    expect(seen.find((s) => s.version === v2.manifest.dataVersion)!.toldNewBefore).toBe(false)
    expect(told).toContain(v2.manifest.dataVersion)
    off()
    const n = seen.length
    // the step removed: a repair to the bundled places swaps again without it
    await t.svc.resetPlaces()
    expect(t.svc.places?.info.dataVersion).toBe(v1.manifest.dataVersion)
    expect(seen.length).toBe(n)
  })
})

describe('after a switch: what the person is told (ux.md S-19)', () => {
  it('AU-DUP-10 one notice with the new count and date and how many saved places left the map; the first install says nothing [REQ-05][REQ-09]', async () => {
    const t = await start()
    expect(t.notices).toEqual([])
    await saveRoles(t, ['removedAlone', 'moved20', 'renamed'])
    await t.svc.check()
    await until(() => t.notices.length > 0)
    expect(t.notices).toEqual([
      { dataVersion: v2.manifest.dataVersion, dataDate: v2.manifest.dataDate, places: v2.manifest.counts.places, gone: 1, newLayers: [] },
    ])
  })

  it('AU-DUP-12 "New on the map" names the layers whose key is new, in the new order [REQ-05]', () => {
    const before = [{ key: 'rocks' }, { key: 'wells' }]
    const next = [
      { key: 'caves', name: 'Caves' },
      { key: 'rocks', name: 'Rocks' },
      { key: 'trees', name: 'Ancient trees' },
      { key: 'wells', name: 'Holy wells' },
    ]
    expect(newLayerNames(before, next)).toEqual(['Caves', 'Ancient trees'])
    expect(newLayerNames(next, before.map((l) => ({ ...l, name: l.key })))).toEqual([])
  })

  it('AU-DUP-11 a rollback and a repair of the same version say nothing [REQ-05]', async () => {
    const t = await start()
    await t.svc.resetPlaces()
    await t.svc.check()
    await until(() => t.notices.length > 0)
    await t.svc.bootOpenPrevious()
    expect(t.notices).toHaveLength(1)
  })
})

describe('the size of what is on the phone', () => {
  it('AU-DUP-20 the bundled version\'s size, then the update\'s, which a restart still knows [REQ-05]', async () => {
    const t = await start()
    expect(t.svc.sizeBytes).toBe(v1.manifest.db.bytes + v1.manifest.points.bytes)
    await t.svc.check()
    expect(t.svc.sizeBytes).toBe(v2.manifest.db.bytes + v2.manifest.points.bytes)
    await t.storage.flushDb()
    const again = await start({ idb: t.idb, now: 50 * DAY + 1000 })
    expect(again.svc.places!.info.dataVersion).toBe(v2.manifest.dataVersion)
    await until(() => again.svc.sizeBytes !== null)
    expect(again.svc.sizeBytes).toBe(v2.manifest.db.bytes + v2.manifest.points.bytes)
  })
})

describe('an install cut off (D-DATA-27 "App killed at any step")', () => {
  it('AU-DUP-30 a reconcile cut off half way leaves the old places in use, and the next start brings every saved place back to a place that exists [REQ-05][REQ-09]', async () => {
    const t = await start({ failRelinkAt: 2 })
    // v1's names for the places v2 calls removedTwin and reusedId
    const saved = await saveRoles(t, ['layerMoved', 'artworkAlsoWriters1', 'charmTrail1', 'moved20'])
    await t.svc.check()
    expect(t.svc.lastResult).toMatchObject({ kind: 'Failed', code: 'reconcile' })
    expect(t.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
    // half the reconcile was written: the setting no longer claims the saved places match any version
    expect(await t.user.getSetting('data.reconciled')).not.toBe(v1.manifest.dataVersion)
    await t.storage.flushDb()

    const next = await start({ idb: t.idb, now: 50 * DAY + 1000 })
    expect(next.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
    expect(await next.user.getSetting('data.reconciled')).toBe(v1.manifest.dataVersion)
    const live = [...(await next.user.visitedIds())]
    expect(live).toHaveLength(saved.length)
    const found = await next.svc.places!.byIds(live)
    expect(found.map((r) => r.id).sort()).toEqual([...live].sort())
    expect(await next.user.listOrphans({ includeDismissed: true })).toEqual([])
  })

  it('AU-DUP-31 files left by an install cut off before the switch are removed at the next start; the active version is untouched [REQ-05]', async () => {
    const t = await start()
    const files = await openIdbFileStore(t.idb)
    await files.put('staging:db', new Uint8Array([1, 2, 3]))
    await files.put(placesKey(v2.manifest.dataVersion), new Uint8Array([4, 5, 6]))
    const next = await start({ idb: t.idb })
    expect(next.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
    const keys = await files.keys()
    expect(keys).not.toContain('staging:db')
    expect(keys).not.toContain(placesKey(v2.manifest.dataVersion))
    expect(keys).toContain(placesKey(v1.manifest.dataVersion))
  })
})

describe('places that left the map (data.md 7.3, ux.md S-19)', () => {
  async function updated(roleNames: string[]) {
    const t = await start()
    const saved = await saveRoles(t, roleNames)
    await t.svc.check()
    expect(t.svc.places!.info.dataVersion).toBe(v2.manifest.dataVersion)
    return { t, saved }
  }

  it('AU-DUP-40 a removed place is listed from its snapshot, an uncertain guess with the place it was linked to; places that were simply moved, renamed or re-numbered are not listed [REQ-05][REQ-09]', async () => {
    const { t } = await updated(['removedAlone', 'removedTwoCandidates', 'moved20', 'renamed', 'layerMoved', 'charmTrail1'])
    const gone = await t.svc.gonePlaces()
    expect(gone).toEqual([
      expect.objectContaining({ kind: 'gone', id: R1.removedAlone!.id, name: R1.removedAlone!.name, layer: R1.removedAlone!.layer, reason: 'removed' }),
      expect.objectContaining({ kind: 'unsure', id: R1.removedTwoCandidates!.id, newId: R2.candidateNear!.id, name: R1.removedTwoCandidates!.name, newName: R2.candidateNear!.name }),
    ])
    const g = gone[0]!
    expect(g.lat5).toBeTypeOf('number')
    expect(g.lon5).toBeTypeOf('number')
  })

  it('AU-DUP-41 Keep hides a removed place from the notice and the page but never from the lists [REQ-05][REQ-09]', async () => {
    const { t } = await updated(['removedAlone'])
    await t.svc.keepGone(R1.removedAlone!.id)
    expect(await t.svc.gonePlaces()).toEqual([])
    expect(await t.user.visitedIds()).toEqual(new Set([R1.removedAlone!.id]))
  })

  it('AU-DUP-42 Relink moves the person\'s lists to the chosen place; the removed place leaves this list [REQ-05][REQ-09]', async () => {
    const { t } = await updated(['removedAlone'])
    const before = t.svc.changes
    const target = (await t.svc.places!.byIds([R2.added1!.id]))[0]!
    await t.svc.relinkGone(R1.removedAlone!.id, target.id)
    expect(await t.user.visitedIds()).toEqual(new Set([target.id]))
    expect(await t.svc.gonePlaces()).toEqual([])
    expect(t.svc.changes).toBe(before + 1)
    const link = (await t.user.listLinks(5)).find((l) => l.oldId === R1.removedAlone!.id)!
    expect(link).toMatchObject({ newId: target.id, how: 'manual', needsConfirm: 0 })
  })

  it('AU-DUP-46 the places offered for Relink are the ones round the saved position, nearest first [REQ-05][REQ-09]', async () => {
    const { t } = await updated(['removedTwoCandidates'])
    const g = (await t.svc.gonePlaces())[0]!
    const near = await t.svc.nearby({ lat5: g.lat5, lon5: g.lon5 })
    const ids = near.map((r) => r.id)
    expect(ids).toContain(R2.candidateNear!.id)
    expect(ids).toContain(R2.candidateFar!.id)
    expect(near.map((r) => r.distM)).toEqual([...near.map((r) => r.distM)].sort((a, b) => a - b))
    expect(near.every((r) => r.distM <= 2000)).toBe(true)
  })

  it('AU-DUP-43 Yes, it is: the guess stays and the question goes [REQ-05][REQ-09]', async () => {
    const { t } = await updated(['removedTwoCandidates'])
    await t.svc.confirmLink(R1.removedTwoCandidates!.id)
    expect(await t.svc.gonePlaces()).toEqual([])
    expect(await t.user.visitedIds()).toEqual(new Set([R2.candidateNear!.id]))
  })

  it('AU-DUP-44 No, choose another: the lists move from the guess to the place chosen, and the question goes [REQ-05][REQ-09]', async () => {
    const { t } = await updated(['removedTwoCandidates'])
    await t.svc.relinkGone(R1.removedTwoCandidates!.id, R2.candidateFar!.id, R2.candidateNear!.id)
    expect(await t.user.visitedIds()).toEqual(new Set([R2.candidateFar!.id]))
    expect(await t.svc.gonePlaces()).toEqual([])
    const link = (await t.user.listLinks(5)).find((l) => l.oldId === R1.removedTwoCandidates!.id)!
    expect(link).toMatchObject({ newId: R2.candidateFar!.id, how: 'manual', needsConfirm: 0 })
  })

  it('AU-DUP-45 a relink to a place that is not in the places is refused and changes nothing [REQ-05][REQ-09]', async () => {
    const { t } = await updated(['removedAlone'])
    await expect(t.svc.relinkGone(R1.removedAlone!.id, 'no-such-place')).rejects.toThrow()
    expect(await t.user.visitedIds()).toEqual(new Set([R1.removedAlone!.id]))
    expect(await t.svc.gonePlaces()).toHaveLength(1)
  })
})
