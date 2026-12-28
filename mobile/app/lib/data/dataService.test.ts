import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { ActiveState, PlacesStore, StageProgress } from '@rocks/core/ports'
import { createBrowserStorage } from '../adapters/storage/browser'
import { placesKey } from '../adapters/storage/webInstaller'
import type { FetchLike } from '../adapters/storage/webInstaller'
import { FakeIdbFactory } from '../adapters/storage/testing/fakeIdb'
import type { BuiltFixture } from '../adapters/storage/testing/fixtures'
import { buildFixture } from '../adapters/storage/testing/fixtures'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { BootFailure } from '../boot/boot'
import { DataService, progressFraction } from './dataService'
import { MemoryPhotoFiles } from '../adapters/photoFiles/fake'

const SITE = 'http://site.test/'
const DATA = 'https://data.test/data/'
const v1 = buildFixture('v1')
const v2 = buildFixture('v2')

function host(base: string, fx: BuiltFixture, log: string[] = [], failFile = false): Record<string, () => Uint8Array | string | null> {
  return {
    [`${base}manifest.json`]: () => fx.manifestText,
    [`${base}${fx.manifest.db.file}`]: () => (failFile ? null : fx.dbGz),
    [`${base}${fx.manifest.points.file}`]: () => (failFile ? null : fx.pointsGz),
  }
}

/** A fetch over such maps; a url not in them is a 404, and every url asked for is logged. */
function fetcher(maps: Array<Record<string, () => Uint8Array | string | null>>, log: string[]): FetchLike {
  return async (url) => {
    log.push(url)
    for (const m of maps) {
      const f = m[url]?.()
      if (f === undefined || f === null) continue
      const bytes = typeof f === 'string' ? new TextEncoder().encode(f) : f.slice()
      return { status: 200, ok: true, arrayBuffer: async () => bytes.buffer as ArrayBuffer, text: async () => new TextDecoder().decode(bytes) }
    }
    return { status: 404, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
  }
}

/** The browser storage with the phone plugin's rule: one open connection per name (CapacitorSQLite: "Connection <name> already exists"). */
function onePerName<S extends { openPlaces(a: ActiveState): Promise<PlacesStore> }>(storage: S): S {
  const open = new Set<string>()
  return Object.create(storage, {
    openPlaces: {
      value: async (a: ActiveState): Promise<PlacesStore> => {
        const name = a.current.dbName
        if (open.has(name)) throw new Error(`Connection ${name} already exists`)
        const store = await storage.openPlaces(a)
        open.add(name)
        const close = store.close.bind(store)
        store.close = async () => {
          open.delete(name)
          await close()
        }
        return store
      },
    },
  }) as S
}

interface Setup {
  bundled?: BuiltFixture | null
  idb?: FakeIdbFactory
  appVersion?: string
  dataUrl?: string
  remote?: BuiltFixture
  remoteBroken?: boolean
  now?: number
  /** The phone's plugin rule: a second connection with the name of one that is open is refused ("already exists"). */
  oneConnectionPerName?: boolean
}

async function start(o: Setup = {}) {
  const idb = o.idb ?? new FakeIdbFactory()
  const log: string[] = []
  const bundled = o.bundled === undefined ? v1 : o.bundled
  const maps = [host(`${SITE}data/snapshot/`, bundled ?? v1)]
  if (o.remote) maps.push(host(DATA, o.remote, log, o.remoteBroken))
  const clock = new FakeClock({ nowMs: o.now ?? 50 * 24 * 3600 * 1000 })
  const sqlite3 = await loadSqliteForTests()
  const browserStorage = createBrowserStorage({ clock, sqlite3: loadSqliteForTests, idb, fetch: fetcher(maps, log), baseUri: () => SITE, online: () => true })
  const storage = o.oneConnectionPerName ? onePerName(browserStorage) : browserStorage
  const changes: number[] = []
  const warnings: string[] = []
  const failures: string[] = []
  const photoFiles = new MemoryPhotoFiles()
  const svc = new DataService({
    storage,
    installer: storage.installer,
    clock,
    log: { info: () => undefined, warn: (_c, m) => void warnings.push(m), error: () => undefined },
    appVersion: o.appVersion ?? '1.0.0',
    dataUrl: () => o.dataUrl ?? '',
    readBundledManifest: async () => (bundled === null ? null : bundled.manifestText),
    memoryUser: async () => openUserStore(openWasmDb(sqlite3, {}), clock.now()),
    onChange: () => void changes.push(1),
    onBundledFailed: (code) => void failures.push(code),
    photoFiles,
  })
  return { svc, storage, idb, log, clock, changes, warnings, failures, photoFiles }
}

/** Waits for a condition by yielding, with a deadline counted in turns (no timers). */
async function until(cond: () => boolean, turns = 4000): Promise<void> {
  for (let i = 0; i < turns; i++) {
    if (cond()) return
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  throw new Error('until: not reached')
}

const snapFor = (id: string, name: string, layer: string, lat5: number, lon5: number) => ({ placeId: id, name, layer, lat5, lon5 })

describe('the data service: first start and every cold start', () => {
  it('AU-DAT-01 the first start installs the bundled snapshot with rising progress, opens it, and opens the user database beside it [REQ-05][REQ-03]', async () => {
    const t = await start()
    const progress: number[] = []
    const [opened] = await Promise.all([t.svc.bootOpen((p) => progress.push(p)), t.svc.openUser()])
    expect(opened).toEqual({ count: v1.manifest.counts.places, version: v1.manifest.dataVersion, needsNewerApp: false })
    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(1)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(progress.length).toBeGreaterThan(4)
    expect(t.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
    expect(t.svc.active!.current.source).toBe('asset')
    expect((await t.storage.installer.readActive())!.healthyStarts).toBe(1)
    expect(t.svc.user).not.toBeNull()
    expect(t.svc.userInMemory).toBe(false)
    expect(t.svc.updater.lastResult).toEqual({ kind: 'updated', dataVersion: v1.manifest.dataVersion })
    expect(await t.svc.updater.state.kind).toBe('Idle')
  })

  it('AU-DAT-02 the next start installs nothing, opens what is there, and the first healthy start settles the pointer [REQ-05]', async () => {
    const first = await start()
    await Promise.all([first.svc.bootOpen(() => undefined), first.svc.openUser()])
    const second = await start({ idb: first.idb })
    const log = second.log
    const progress: number[] = []
    const opened = await second.svc.bootOpen((p) => progress.push(p))
    expect(opened.version).toBe(v1.manifest.dataVersion)
    expect(progress).toEqual([])
    expect(log).toEqual([])
    expect(second.svc.updater.state.kind).toBe('Idle')
    expect(await second.svc.places!.byNumber(1)).not.toBeNull()
  })

  it('AU-DAT-03 what the person marked survives a restart [REQ-09]', async () => {
    const a = await start()
    const [, user] = await Promise.all([a.svc.bootOpen(() => undefined), a.svc.openUser()])
    await user.setVisited(snapFor('x', 'X', 'rocks', 5100000, -100000), '2026-12-01', 'local', 1)
    await a.storage.flushDb()
    const b = await start({ idb: a.idb })
    const [, user2] = await Promise.all([b.svc.bootOpen(() => undefined), b.svc.openUser()])
    expect(await user2.visitedIds()).toEqual(new Set(['x']))
  })

  it('AU-DAT-04 a bundle newer than the installed data installs in the background as an update, reconciles what was saved, and keeps the old until the next healthy start [REQ-05][REQ-09]', async () => {
    const a = await start()
    const [, user] = await Promise.all([a.svc.bootOpen(() => undefined), a.svc.openUser()])
    // the person saved places while v1 was installed
    const R = (v: 'v1' | 'v2') => JSON.parse(readRoles(v)) as Record<string, { id: string }>
    const places1 = a.svc.places!
    const saved: string[] = []
    for (const role of ['moved20', 'removedAlone', 'layerMoved']) {
      const id = R('v1')[role]!.id
      const row = (await places1.byIds([id]))[0]!
      await user.setVisited(snapFor(id, row.name, places1.info.layers[row.layer]!.key, row.lat5, row.lon5), '2026-11-02', 'local', 1)
      saved.push(id)
    }
    await a.storage.flushDb()

    // the app was updated: its bundle is v2
    const b = await start({ idb: a.idb, bundled: v2 })
    const [opened, user2] = await Promise.all([b.svc.bootOpen(() => undefined), b.svc.openUser()])
    expect(opened.version).toBe(v1.manifest.dataVersion) // the person is not kept waiting
    await until(() => b.svc.places!.info.dataVersion === v2.manifest.dataVersion)
    await until(() => b.svc.updater.state.kind === 'Idle' && b.svc.updater.lastResult?.kind === 'updated')
    expect(b.svc.changes).toBe(1)
    const active = (await b.storage.installer.readActive())!
    expect(active.current.dataVersion).toBe(v2.manifest.dataVersion)
    expect(active.previous!.dataVersion).toBe(v1.manifest.dataVersion)
    expect(await user2.getSetting('data.reconciled')).toBe(v2.manifest.dataVersion)
    expect([...(await user2.listOrphans({ includeDismissed: true }))].map((o) => o.placeId)).toEqual([R('v1').removedAlone!.id])
    expect((await user2.listLinks(10)).map((l) => [l.oldId, l.how])).toEqual([[R('v1').layerMoved!.id, 'alias']])
    // the next cold start is healthy: the old version goes
    const c = await start({ idb: a.idb, bundled: v2 })
    await c.svc.bootOpen(() => undefined)
    const settled = (await c.storage.installer.readActive())!
    expect(settled.previous).toBeNull()
    expect(settled.healthyStarts).toBe(1)
    const keys = await (await import('../adapters/storage/fileStore')).openIdbFileStore(a.idb).then((f) => f.keys())
    expect(keys.filter((k) => k.startsWith('places:'))).toEqual([placesKey(v2.manifest.dataVersion)])
  })

  it('AU-DAT-04b a newer bundle that could not be put in is tried again each time the app comes back, without a restart; the reason is told once, and once in use there is nothing more to do [REQ-05]', async () => {
    const a = await start()
    await Promise.all([a.svc.bootOpen(() => undefined), a.svc.openUser()])
    await a.storage.flushDb()

    const b = await start({ idb: a.idb, bundled: v2 })
    const room = b.storage.installer.freeSpace.bind(b.storage.installer)
    let full = true
    b.storage.installer.freeSpace = async () => (full ? 1000 : room())
    await Promise.all([b.svc.bootOpen(() => undefined), b.svc.openUser()])
    await until(() => b.warnings.includes('the bundled update did not install'))
    await b.svc.takeBundled()
    expect(b.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
    expect(b.failures).toEqual(['no-space'])

    full = false
    await b.svc.takeBundled()
    expect(b.svc.places!.info.dataVersion).toBe(v2.manifest.dataVersion)
    expect((await b.storage.installer.readActive())!.current.dataVersion).toBe(v2.manifest.dataVersion)
    const asked = b.log.length
    await b.svc.takeBundled()
    expect(b.log).toHaveLength(asked)
    // no newer bundle: coming back to the screen does nothing
    await a.svc.takeBundled()
    expect(a.failures).toEqual([])
  })

  it('AU-DAT-05 a damaged active database: boot fails with open_failed, there is no earlier version, and installing the bundle repairs it [REQ-05]', async () => {
    const a = await start()
    await Promise.all([a.svc.bootOpen(() => undefined), a.svc.openUser()])
    const files = await (await import('../adapters/storage/fileStore')).openIdbFileStore(a.idb)
    await files.delete(placesKey(v1.manifest.dataVersion))
    const b = await start({ idb: a.idb })
    await b.svc.openUser()
    await expect(b.svc.bootOpen(() => undefined)).rejects.toMatchObject({ name: 'BootFailure', code: 'open_failed' })
    await expect(b.svc.bootOpenPrevious()).rejects.toBeInstanceOf(BootFailure)
    const progress: number[] = []
    const fixed = await b.svc.bootInstallBundled((p) => progress.push(p))
    expect(fixed.version).toBe(v1.manifest.dataVersion)
    expect(progress.at(-1)).toBe(1)
    expect(await b.svc.places!.byNumber(1)).not.toBeNull()
    expect((await b.storage.installer.readActive())!.previous).toBeNull()
  })

  it('AU-DAT-06 a snapshot that cannot be read: bundle_missing with nothing installed, and no problem when something is installed [REQ-05]', async () => {
    const none = await start({ bundled: null })
    await expect(none.svc.bootOpen(() => undefined)).rejects.toMatchObject({ code: 'bundle_missing' })
    await expect(none.svc.bootInstallBundled(() => undefined)).rejects.toMatchObject({ code: 'bundle_missing' })
    const a = await start()
    await Promise.all([a.svc.bootOpen(() => undefined), a.svc.openUser()])
    const later = await start({ idb: a.idb, bundled: null })
    expect((await later.svc.bootOpen(() => undefined)).version).toBe(v1.manifest.dataVersion)
  })

  it('AU-DAT-07 an install that fails is a BootFailure naming the cause, nothing is half installed, and trying again works [REQ-05]', async () => {
    const t = await start()
    const files = await (await import('../adapters/storage/fileStore')).openIdbFileStore(t.idb)
    // break the bundle for one try: the data file answers 404
    const broken = await startBroken(t.idb)
    await expect(Promise.all([broken.svc.bootOpen(() => undefined), broken.svc.openUser()])).rejects.toMatchObject({ code: 'open_failed' })
    expect(await files.keys()).toEqual(['me-db'])
    const ok = await start({ idb: t.idb })
    const [opened] = await Promise.all([ok.svc.bootOpen(() => undefined), ok.svc.openUser()])
    expect(opened.version).toBe(v1.manifest.dataVersion)
  })

  async function startBroken(idb: FakeIdbFactory) {
    const log: string[] = []
    const clock = new FakeClock({ nowMs: 1 })
    const storage = createBrowserStorage({ clock, sqlite3: loadSqliteForTests, idb, fetch: fetcher([{ [`${SITE}data/snapshot/manifest.json`]: () => v1.manifestText }], log), baseUri: () => SITE, online: () => true })
    const sqlite3 = await loadSqliteForTests()
    const svc = new DataService({
      storage,
      installer: storage.installer,
      clock,
      log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      appVersion: '1.0.0',
      dataUrl: () => '',
      readBundledManifest: async () => v1.manifestText,
      memoryUser: async () => openUserStore(openWasmDb(sqlite3, {}), 1),
      onChange: () => undefined,
    })
    return { svc }
  }

  it('AU-DAT-08 data that needs a newer app opens anyway and says so; never a block [REQ-05]', async () => {
    // The fixture's minAppVersion is 0.1.0 now (it was 1.0.0 before the data build was corrected): an app older than that.
    const old = await start({ appVersion: '0.0.9' })
    const [opened] = await Promise.all([old.svc.bootOpen(() => undefined), old.svc.openUser()])
    expect(opened.needsNewerApp).toBe(true)
    expect(old.svc.needsNewerApp).toBe(true)
    expect(opened.count).toBe(v1.manifest.counts.places)
  })

  it('AU-DAT-09 when the user database cannot be opened, the in-memory one lets the install reconcile and the app run; the flag says so [REQ-05][REQ-09]', async () => {
    const t = await start()
    const boot = t.svc.bootOpen(() => undefined)
    // the real user database failed: boot falls back
    await t.svc.openUserInMemory()
    await boot
    expect(t.svc.userInMemory).toBe(true)
    await t.svc.user!.setVisited(snapFor('a', 'A', 'rocks', 5100000, -100000), '2026-12-01', 'local', 1)
    expect(await t.svc.user!.visitedIds()).toEqual(new Set(['a']))
  })

  it('AU-DAT-09c an install made while the user database was in memory is reconciled at the next start, when the real one opens (data-integrity F2) [REQ-05][REQ-09]', async () => {
    const idb = new FakeIdbFactory()
    // Start 1: the first version installs, the person saves a place that version 2 moves.
    const one = await start({ idb, bundled: v1 })
    const [, user] = await Promise.all([one.svc.bootOpen(() => undefined), one.svc.openUser()])
    const id = JSON.parse(readRoles('v1')).moved20.id as string
    const row = (await one.svc.places!.byIds([id]))[0]!
    await user.setVisited(snapFor(id, row.name, one.svc.places!.info.layers[row.layer]!.key, row.lat5, row.lon5), '2026-11-02', 'local', 1)
    expect(await user.getSetting('data.reconciled')).toBe(v1.manifest.dataVersion)
    await one.storage.flushDb()
    // Start 2: the app brings version 2, but the real user database could not be opened: the install reconciles a throw-away one.
    const two = await start({ idb, bundled: v2 })
    const boot = two.svc.bootOpen(() => undefined)
    await two.svc.openUserInMemory()
    await boot
    await until(() => two.svc.updater.lastResult?.kind === 'updated')
    expect((await two.storage.installer.readActive())!.current.dataVersion).toBe(v2.manifest.dataVersion)
    // Start 3: the real user database opens again; it was never reconciled with version 2, so this start does it.
    const three = await start({ idb, bundled: v2 })
    const [, real] = await Promise.all([three.svc.bootOpen(() => undefined), three.svc.openUser()])
    await three.svc.whenReconciled()
    expect(await real.getSetting('data.reconciled')).toBe(v2.manifest.dataVersion)
    const moved = (await three.svc.places!.byIds([id]))[0]!
    expect((await real.visitedPage(5, 0))[0]!.snapLat5).toBe(moved.lat5)
    expect(moved.lat5).not.toBe(row.lat5)
    // Start 4 finds nothing to do: the setting already names the active version.
    await three.storage.flushDb()
    const four = await start({ idb, bundled: v2 })
    const [, again] = await Promise.all([four.svc.bootOpen(() => undefined), four.svc.openUser()])
    await four.svc.whenReconciled()
    expect(await again.getSetting('data.reconciled')).toBe(v2.manifest.dataVersion)
  })

  it('AU-DAT-09d after a rollback the saved places are reconciled against the older places (data-integrity F2, data.md 11.6) [REQ-05][REQ-09]', async () => {
    const t = await start({ dataUrl: DATA, remote: v2 })
    const [, user] = await Promise.all([t.svc.bootOpen(() => undefined), t.svc.openUser()])
    await t.svc.check({ manual: true })
    expect(await user.getSetting('data.reconciled')).toBe(v2.manifest.dataVersion)
    const back = await t.svc.bootOpenPrevious()
    await t.svc.whenReconciled()
    expect(back.version).toBe(v1.manifest.dataVersion)
    expect(await user.getSetting('data.reconciled')).toBe(v1.manifest.dataVersion)
  })

  it('AU-DAT-09b in the browser a stored user database that cannot be used is the same failure as on the phone: openUser throws, the fallback runs, the stored copy is untouched [REQ-05][REQ-09]', async () => {
    const a = await start()
    const files = await (await import('../adapters/storage/fileStore')).openIdbFileStore(a.idb)
    await files.put('me-db', new Uint8Array(8192).fill(3))
    await expect(a.svc.openUser()).rejects.toBeInstanceOf(Error)
    expect(a.svc.userInMemory).toBe(false)
    const boot = a.svc.bootOpen(() => undefined)
    await a.svc.openUserInMemory()
    await boot
    expect(a.svc.userInMemory).toBe(true)
    await a.svc.user!.setVisited(snapFor('a', 'A', 'rocks', 5100000, -100000), '2026-12-01', 'local', 1)
    await a.storage.flushDb()
    expect(await files.get('me-db')).toEqual(new Uint8Array(8192).fill(3))
  })

  it('AU-DAT-10 if the in-memory user database cannot be made either, the install that waits for it fails instead of hanging [REQ-05]', async () => {
    const t = await start()
    const failing = new DataService({
      storage: t.storage,
      installer: t.storage.installer,
      clock: t.clock,
      log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      appVersion: '1.0.0',
      dataUrl: () => '',
      readBundledManifest: async () => v1.manifestText,
      memoryUser: async () => {
        throw new Error('no memory')
      },
      onChange: () => undefined,
    })
    const boot = failing.bootOpen(() => undefined)
    await expect(failing.openUserInMemory()).rejects.toThrow('no memory')
    await expect(boot).rejects.toMatchObject({ code: 'open_failed' })
  })

  it('AU-DAT-11b putting the bundled places back closes the open connection of that name first, as the phone\'s plugin requires (data-integrity F3) [REQ-05]', async () => {
    const t = await start({ oneConnectionPerName: true })
    await Promise.all([t.svc.bootOpen(() => undefined), t.svc.openUser()])
    await t.svc.resetPlaces()
    expect(t.svc.updater.lastResult).toEqual({ kind: 'updated', dataVersion: v1.manifest.dataVersion })
    expect((await t.svc.places!.byNumber(1))!.id).toBeTruthy()
    // And again: the new connection is the one that is open, and it can be closed and replaced in turn.
    await t.svc.resetPlaces()
    expect(t.svc.updater.lastResult).toEqual({ kind: 'updated', dataVersion: v1.manifest.dataVersion })
  })

  it('AU-DAT-11 placeLatLon, resetUser and resetPlaces [REQ-05][REQ-09]', async () => {
    const t = await start()
    const [, user] = await Promise.all([t.svc.bootOpen(() => undefined), t.svc.openUser()])
    const row = (await t.svc.places!.byNumber(3))!
    expect(await t.svc.placeLatLon(row.id)).toEqual({ lat: row.lat5 / 1e5, lon: row.lon5 / 1e5 })
    expect(await t.svc.placeLatLon('nope')).toBeNull()
    await user.setVisited(snapFor('a', 'A', 'rocks', 1, 2), '2026-12-01', 'local', 1)
    await user.setSetting('ui.x', '1')
    await t.photoFiles.write('01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d.jpg', new Blob([new Uint8Array([0xff, 0xd8, 0xff])]))
    await t.svc.resetUser()
    expect(await user.visitedIds()).toEqual(new Set())
    expect(await user.getSetting('ui.x')).toBeNull()
    // the photos' own copies go with the database [REQ-22]
    expect(t.photoFiles.names()).toEqual([])
    await t.svc.resetPlaces()
    expect((await t.svc.places!.byNumber(1))!.id).toBeTruthy()
    expect(t.svc.updater.lastResult).toEqual({ kind: 'updated', dataVersion: v1.manifest.dataVersion })
  })
})

describe('the data service: updates over the network', () => {
  it('AU-DAT-20 with a data address, a check finds fixture v2, downloads it, reconciles the saved places and switches [REQ-05]', async () => {
    const t = await start({ dataUrl: DATA, remote: v2 })
    const [, user] = await Promise.all([t.svc.bootOpen(() => undefined), t.svc.openUser()])
    const id = JSON.parse(readRoles('v1')).moved20.id as string
    const row = (await t.svc.places!.byIds([id]))[0]!
    await user.setVisited(snapFor(id, row.name, t.svc.places!.info.layers[row.layer]!.key, row.lat5, row.lon5), '2026-11-02', 'local', 1)
    const before = t.svc.changes
    await t.svc.check({ manual: true })
    expect(t.svc.updater.lastResult).toEqual({ kind: 'updated', dataVersion: v2.manifest.dataVersion })
    expect(t.svc.places!.info.dataVersion).toBe(v2.manifest.dataVersion)
    expect(t.svc.changes).toBe(before + 1)
    const moved = (await t.svc.places!.byIds([id]))[0]!
    expect((await user.visitedPage(5, 0))[0]!.snapLat5).toBe(moved.lat5)
    expect(t.log.filter((u) => u.startsWith(DATA)).length).toBe(3) // manifest and two files
    expect((await t.storage.installer.readActive())!.current.source).toBe('network')
    // a second check an hour later does not ask again, and a manual one says up to date
    await t.svc.check({ manual: true })
    expect(t.svc.updater.lastResult).toEqual({ kind: 'UpToDate' })
  })

  it('AU-DAT-21 a corrupt download leaves the places as they were, and the failure is readable [REQ-05]', async () => {
    const bad = { ...v2, dbGz: (() => { const b = v2.dbGz.slice(); b[50] = b[50]! ^ 0xff; return b })() }
    const t = await start({ dataUrl: DATA, remote: bad })
    await Promise.all([t.svc.bootOpen(() => undefined), t.svc.openUser()])
    await t.svc.check({ manual: true })
    expect(t.svc.updater.lastResult).toMatchObject({ kind: 'Failed', code: 'hash-gzip' })
    expect(t.svc.places!.info.dataVersion).toBe(v1.manifest.dataVersion)
    expect((await t.storage.installer.readActive())!.current.dataVersion).toBe(v1.manifest.dataVersion)
  })

  it('AU-DAT-22 with no data address the check says there is nowhere to look [REQ-05]', async () => {
    const t = await start({ dataUrl: '' })
    await Promise.all([t.svc.bootOpen(() => undefined), t.svc.openUser()])
    await t.svc.check({ manual: true })
    expect(t.svc.updater.lastResult).toEqual({ kind: 'NoSource' })
  })
})

describe('install progress', () => {
  it('AU-DAT-30 the bar rises through download, verify, unpack and check of the database, then the same for the points file, never past 1 [REQ-05]', () => {
    const p = (file: 'db' | 'points', phase: StageProgress['phase'], done: number, total: number): StageProgress => ({ requestId: 'r', file, phase, done, total })
    const seq = [
      p('db', 'download', 0, 100),
      p('db', 'download', 50, 100),
      p('db', 'download', 100, 100),
      p('db', 'verify', 0, 100),
      p('db', 'unpack', 0, 100),
      p('db', 'unpack', 100, 100),
      p('db', 'check', 1, 1),
      p('points', 'download', 0, 10),
      p('points', 'download', 10, 10),
      p('points', 'check', 1, 1),
    ].map(progressFraction)
    expect(seq).toEqual([...seq].sort((a, b) => a - b))
    expect(seq[0]).toBe(0)
    expect(seq.at(-1)).toBeCloseTo(1, 10)
    expect(progressFraction(p('db', 'download', 5, 0))).toBe(0)
    expect(progressFraction(p('db', 'download', 500, 100))).toBeLessThanOrEqual(0.9 * 0.7 + 1e-9)
  })
})

import { readFileSync } from 'node:fs'
import path from 'node:path'
function readRoles(v: 'v1' | 'v2'): string {
  return readFileSync(path.resolve(process.cwd(), `../core/fixtures/places/${v}/roles.json`), 'utf8')
}
