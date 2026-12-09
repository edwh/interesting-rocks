// The iPhone's data installer (decision I-22): the bundled snapshot and updates are verified as in the browser, then
// written where the SQLite plugin opens them; the places then open through the plugin like Android's.
import { describe, expect, it } from 'vitest'
import { FakeClock, InstallError } from '@rocks/core/ports'
import type { ActiveState, Manifest, StageProgress } from '@rocks/core/ports'
import { activeVersionFor } from '@rocks/core/data'
import { IOS_DATA_DIR, IOS_DB_DIR, WRITE_SLICE, createIosInstaller, filesOverFilesystem, iosDbPath, toBase64 } from './iosInstaller'
import type { FilesystemLike, IosFiles } from './iosInstaller'
import { createNativeStorage } from './phone'
import { createStorage } from './index'
import { sha256Hex } from './webInstaller'
import type { FetchLike } from './webInstaller'
import { buildFixture } from './testing/fixtures'
import { FakeSqlitePlugin } from './testing/fakePlugin'
import { loadSqliteForTests } from './testing/loadSqlite'

const fx = buildFixture('v1')
const APP = 'capacitor://localhost/'
const DATA = 'https://data.test/data/'

/** The app's Library folder as a map of path to bytes; folders exist when something is in them or mkdir made them. */
class FakeLibrary implements IosFiles {
  readonly files = new Map<string, Uint8Array>()
  readonly dirs = new Set<string>()
  failWrites = false
  readText = async (p: string) => (this.files.has(p) ? new TextDecoder().decode(this.files.get(p)) : null)
  writeText = async (p: string, t: string) => this.write(p, new TextEncoder().encode(t))
  writeBytes = async (p: string, b: Uint8Array) => this.write(p, b.slice())
  private write(p: string, b: Uint8Array): void {
    if (this.failWrites) throw new Error('the disk is full')
    this.files.set(p, b)
  }
  rename = async (from: string, to: string) => {
    const b = this.files.get(from)
    if (b === undefined) throw new Error(`${from} does not exist`)
    const dir = to.split('/').slice(0, -1).join('/')
    if (dir !== '' && !this.dirs.has(dir) && ![...this.files.keys()].some((k) => k.startsWith(`${dir}/`))) throw new Error(`no folder ${dir}`)
    this.files.delete(from)
    this.files.set(to, b)
  }
  remove = async (p: string) => void this.files.delete(p)
  mkdir = async (p: string) => void this.dirs.add(p)
  list = async (dir: string) => [...new Set([...this.files.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1).split('/')[0]!))]
  url = async (p: string) => `${APP}_capacitor_file_/Library/${p}`
}

function serve(files: Record<string, Uint8Array>, log: string[] = []): FetchLike {
  return async (url) => {
    log.push(url)
    const f = files[url]
    if (f === undefined) return { status: 404, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
    const copy = f.slice()
    return { status: 200, ok: true, arrayBuffer: async () => copy.buffer as ArrayBuffer, text: async () => new TextDecoder().decode(copy) }
  }
}

function setup(over: { files?: Record<string, Uint8Array>; metered?: boolean } = {}) {
  const lib = new FakeLibrary()
  const log: string[] = []
  const site: Record<string, Uint8Array> = {
    [`${APP}data/snapshot/${fx.manifest.db.file}`]: fx.dbGz,
    [`${APP}data/snapshot/${fx.manifest.points.file}`]: fx.pointsGz,
    [`${DATA}${fx.manifest.db.file}`]: fx.dbGz,
    [`${DATA}${fx.manifest.points.file}`]: fx.pointsGz,
    ...over.files,
  }
  // the points file is read back from the address the web view serves the Library file at
  const fetch: FetchLike = async (url, init) => {
    const lp = `${APP}_capacitor_file_/Library/`
    if (url.startsWith(lp)) return serve({ [url]: lib.files.get(url.slice(lp.length)) ?? new Uint8Array() }, log)(url, init)
    return serve(site, log)(url, init)
  }
  const inst = createIosInstaller({
    files: lib,
    fetch,
    sqlite3: loadSqliteForTests,
    network: async () => ({ connected: true, metered: over.metered ?? false }),
    baseUri: () => APP,
  })
  return { lib, inst, log }
}

const asset = { kind: 'asset', dir: 'public/data/snapshot' } as const
const req = (source: { kind: 'asset'; dir: string } | { kind: 'network'; baseUrl: string } = asset, m: Manifest = fx.manifest) => ({ requestId: 'r1', manifest: m, source })
const activeFor = (m: Manifest, source: 'asset' | 'network' = 'asset'): ActiveState => ({ format: 1, current: activeVersionFor(m, source, 5), previous: null, healthyStarts: 0 })

describe('the iPhone installer', () => {
  it('AU-IOS-DATA-01 installs the bundled snapshot from the app\'s own folder into the SQLite plugin\'s folder, and the places open through the plugin [REQ-20][REQ-05][REQ-03]', async () => {
    const { lib, inst, log } = setup()
    const seen: StageProgress[] = []
    await inst.stage(req(), (p) => seen.push(p))
    for (const phase of ['download', 'verify', 'unpack', 'check'] as const) expect(seen.some((p) => p.phase === phase)).toBe(true)
    expect(log).toContain(`${APP}data/snapshot/${fx.manifest.db.file}`)
    expect(await inst.readActive()).toBeNull()

    await inst.promote({ manifest: fx.manifest })
    const active = activeFor(fx.manifest)
    await inst.writeActive(active)
    expect(await inst.readActive()).toEqual(active)

    // the database is the raw, verified file under the name the plugin opens for the connection dbName
    const db = lib.files.get(iosDbPath(active.current.dbName))!
    expect(iosDbPath(active.current.dbName)).toBe(`CapacitorDatabase/${active.current.dbName}SQLite.db`)
    expect(db.length).toBe(fx.manifest.db.bytes)
    expect(await sha256Hex(db)).toBe(fx.manifest.db.sha256)
    expect(lib.files.has(`${IOS_DATA_DIR}/${active.current.pointsFile}`)).toBe(true)
    expect(await lib.list(`${IOS_DATA_DIR}/staging`)).toEqual([])

    // the plugin opens it read-only and the places are all there
    const plugin = new FakeSqlitePlugin(await loadSqliteForTests())
    plugin.install(active.current.dbName, db)
    const places = await createNativeStorage({ facade: plugin, clock: new FakeClock() }).openPlaces(active)
    expect(places.info.contentHash).toBe(fx.manifest.contentHash)
    expect(places.info.dataVersion).toBe(fx.manifest.dataVersion)
    expect(places.info.layers.length).toBeGreaterThan(0)

    // and the points come back byte for byte through the web view's file address
    const pts = new Uint8Array(await inst.readPoints(active))
    expect(pts.length).toBe(fx.manifest.points.bytes)
    expect(await sha256Hex(pts)).toBe(fx.manifest.points.sha256)
  })

  it('AU-IOS-DATA-02 an update comes from the data address; the network is metered on a mobile connection; free space is not known [REQ-20][REQ-05]', async () => {
    const { inst, log } = setup({ metered: true })
    await inst.stage(req({ kind: 'network', baseUrl: DATA }), () => undefined)
    expect(log.filter((u) => u.startsWith(DATA))).toEqual([`${DATA}${fx.manifest.db.file}`, `${DATA}${fx.manifest.points.file}`])
    expect(await inst.network()).toEqual({ connected: true, metered: true })
    expect(await inst.freeSpace()).toBe(Number.POSITIVE_INFINITY)
    expect(inst.kind).toBe('native')
  })

  it('AU-IOS-DATA-03 a damaged download fails with its code and leaves nothing staged or live [REQ-20][REQ-05]', async () => {
    const bad = fx.dbGz.slice()
    bad[100] = bad[100]! ^ 0xff
    const { lib, inst } = setup({ files: { [`${APP}data/snapshot/${fx.manifest.db.file}`]: bad } })
    await expect(inst.stage(req(), () => undefined)).rejects.toMatchObject({ code: 'hash-gzip' })
    expect([...lib.files.keys()]).toEqual([])
    await expect(inst.promote({ manifest: fx.manifest })).rejects.toBeInstanceOf(InstallError)
  })

  it('AU-IOS-DATA-04 a write that fails (a full phone) fails the stage as io and clears what was written', async () => {
    const { lib, inst } = setup()
    lib.failWrites = true
    await expect(inst.stage(req(), () => undefined)).rejects.toMatchObject({ code: 'io' })
    expect(await lib.list(`${IOS_DATA_DIR}/staging`)).toEqual([])
  })

  it('AU-IOS-DATA-05 the active database is replaced only to repair it', async () => {
    const { inst } = setup()
    await inst.stage(req(), () => undefined)
    await inst.promote({ manifest: fx.manifest })
    await inst.writeActive(activeFor(fx.manifest))
    await inst.stage(req(), () => undefined)
    await expect(inst.promote({ manifest: fx.manifest })).rejects.toMatchObject({ code: 'io' })
    await inst.promote({ manifest: fx.manifest, force: true })
  })

  it('AU-IOS-DATA-06 cleanup removes other versions\' databases with their journals, their points files and staging, and never the user database', async () => {
    const { lib, inst } = setup()
    const keep = activeFor(fx.manifest).current
    const b = new Uint8Array([1])
    for (const p of [
      `${IOS_DB_DIR}/${keep.dbName}SQLite.db`, `${IOS_DB_DIR}/places_2026_01_01_0_aaSQLite.db`, `${IOS_DB_DIR}/places_2026_01_01_0_aaSQLite.db-wal`,
      `${IOS_DB_DIR}/meSQLite.db`, `${IOS_DATA_DIR}/${keep.pointsFile}`, `${IOS_DATA_DIR}/points/places-old.pts`, `${IOS_DATA_DIR}/staging/x.db`,
      `${IOS_DATA_DIR}/active.json`,
    ]) await lib.writeBytes(p, b)
    const { removed } = await inst.cleanup({ dbNames: [keep.dbName], pointsFiles: [keep.pointsFile] })
    expect(removed.sort()).toEqual(['places_2026_01_01_0_aaSQLite.db', 'places_2026_01_01_0_aaSQLite.db-wal', 'points/places-old.pts', 'staging/x.db'])
    expect([...lib.files.keys()].sort()).toEqual([
      `${IOS_DB_DIR}/${keep.dbName}SQLite.db`, `${IOS_DATA_DIR}/active.json`, `${IOS_DATA_DIR}/${keep.pointsFile}`, `${IOS_DB_DIR}/meSQLite.db`,
    ].sort())
  })

  it('AU-IOS-DATA-07 a stop between removing the old pointer and renaming the new one leaves a pointer readActive still finds', async () => {
    const { lib, inst } = setup()
    const a = activeFor(fx.manifest)
    await lib.writeText(`${IOS_DATA_DIR}/active.json.tmp`, JSON.stringify(a))
    expect(await inst.readActive()).toEqual(a)
    await lib.writeText(`${IOS_DATA_DIR}/active.json`, 'not json')
    expect(await inst.readActive()).toEqual(a)
  })

  it('AU-IOS-DATA-08 createStorage on an iPhone uses the iPhone\'s plugins, and on Android the ir-data ones [REQ-20]', async () => {
    const used: string[] = []
    const fake = (name: string) => async () => (used.push(name), { facade: new FakeSqlitePlugin(await loadSqliteForTests()), installer: setup().inst })
    const ios = createStorage({ native: true, ios: true, plugins: fake('ios') })
    expect(await ios.installer.readActive()).toBeNull()
    expect(used).toEqual(['ios'])
    expect(ios.browser).toBeNull()
    // the real choice, without a plugin: an iPhone takes loadIosPlugins (it names the plugins it imports)
    const { loadIosPlugins } = await import('./phone')
    expect(String(loadIosPlugins)).toMatch(/@capacitor\/filesystem/)
    expect(String(loadIosPlugins)).not.toMatch(/ir-data/)
  })
})

describe('the Filesystem plugin under the iPhone installer', () => {
  function fakeFs() {
    const calls: Array<[string, Record<string, unknown>]> = []
    const files = new Map<string, string>()
    const fs: FilesystemLike = {
      readFile: async (o) => (calls.push(['readFile', o]), { data: files.get(o.path) ?? '' }),
      writeFile: async (o) => (calls.push(['writeFile', o]), files.set(o.path, o.data)),
      appendFile: async (o) => void (calls.push(['appendFile', o]), files.set(o.path, (files.get(o.path) ?? '') + '|' + o.data)),
      rename: async (o) => void calls.push(['rename', o]),
      deleteFile: async (o) => void calls.push(['deleteFile', o]),
      mkdir: async (o) => void calls.push(['mkdir', o]),
      readdir: async (o) => {
        calls.push(['readdir', o])
        const names = [...files.keys()].filter((k) => k.startsWith(`${o.path}/`)).map((k) => ({ name: k.slice(o.path.length + 1) }))
        if (names.length === 0) throw new Error('Folder does not exist.')
        return { files: names }
      },
      getUri: async (o) => ({ uri: `file:///var/Library/${o.path}` }),
    }
    return { fs, calls, files, lib: filesOverFilesystem(fs, (u) => u.replace('file://', 'capacitor://localhost/_capacitor_file_')) }
  }

  it('AU-IOS-DATA-09 bytes go over the bridge as base64 in 1 MiB slices into the Library folder; text as UTF-8 [REQ-20]', async () => {
    const { calls, lib } = fakeFs()
    const bytes = new Uint8Array(WRITE_SLICE * 2 + 5).map((_, i) => i % 251)
    await lib.writeBytes('CapacitorDatabase/ir-data/staging/v.db', bytes)
    const writes = calls.filter(([n]) => n === 'writeFile' || n === 'appendFile')
    expect(writes.map(([n]) => n)).toEqual(['writeFile', 'appendFile', 'appendFile'])
    expect(writes.every(([, o]) => o.directory === 'LIBRARY' && o.encoding === undefined)).toBe(true)
    expect(writes[0]![1]).toMatchObject({ recursive: true, data: toBase64(bytes.subarray(0, WRITE_SLICE)) })
    expect(writes[2]![1].data).toBe(toBase64(bytes.subarray(WRITE_SLICE * 2)))
    expect(atob(toBase64(new Uint8Array([0, 255, 128])))).toBe('\u0000ÿ\u0080')
    await lib.writeText('CapacitorDatabase/ir-data/active.json', '{}')
    expect(calls.at(-1)).toEqual(['writeFile', { path: 'CapacitorDatabase/ir-data/active.json', directory: 'LIBRARY', data: '{}', encoding: 'utf8', recursive: true }])
  })

  it('AU-IOS-DATA-10 a missing file reads as null, a missing folder lists as empty, removing a missing file is quiet, and the points address is the web view\'s file address', async () => {
    const { calls, lib } = fakeFs()
    expect(await lib.readText('CapacitorDatabase/ir-data/active.json')).toBeNull()
    expect(await lib.list('CapacitorDatabase/ir-data/points')).toEqual([])
    await lib.remove('CapacitorDatabase/nothing.db')
    expect(calls.some(([n]) => n === 'deleteFile' || n === 'readFile')).toBe(false)
    expect(await lib.url('CapacitorDatabase/ir-data/points/p.pts')).toBe('capacitor://localhost/_capacitor_file_/var/Library/CapacitorDatabase/ir-data/points/p.pts')
  })
})
