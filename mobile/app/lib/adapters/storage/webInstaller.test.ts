import { describe, expect, it } from 'vitest'
import { gzipSync } from 'fflate'
import { FakeClock, InstallError } from '@rocks/core/ports'
import type { Manifest, StageProgress } from '@rocks/core/ports'
import { activeVersionFor } from '@rocks/core/data'
import { MemoryFileStore, bytesToText } from './fileStore'
import { createBrowserStorage } from './browser'
import { createWebInstaller, gunzip, loadPlacesBytes, manifestKey, placesKey, pointsKey, sha256Hex } from './webInstaller'
import type { FetchLike } from './webInstaller'
import { buildFixture } from './testing/fixtures'
import { loadSqliteForTests } from './testing/loadSqlite'

const fx = buildFixture('v1')
const SITE = 'http://site.test/app/'

/** A fetch over a map of url -> bytes, with the Response shape the installer uses. */
function serve(files: Record<string, Uint8Array | { status: number }>, log: string[] = []): FetchLike {
  return async (url, init) => {
    log.push(url)
    if (init?.signal?.aborted) throw new Error('aborted')
    const f = files[url]
    if (f === undefined) return { status: 404, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
    if (!(f instanceof Uint8Array)) return { status: f.status, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
    const copy = f.slice()
    return {
      status: 200,
      ok: true,
      arrayBuffer: async () => copy.buffer as ArrayBuffer,
      text: async () => new TextDecoder().decode(copy),
      body: {
        getReader() {
          let sent = 0
          return {
            async read() {
              if (sent >= copy.length) return { done: true }
              const part = copy.slice(sent, sent + 20000)
              sent += part.length
              return { done: false, value: part }
            },
          }
        },
      },
    }
  }
}

const snapshotFiles = (m: Manifest = fx.manifest): Record<string, Uint8Array> => ({
  [`${SITE}data/snapshot/manifest.json`]: new TextEncoder().encode(fx.manifestText),
  [`${SITE}data/snapshot/${m.db.file}`]: fx.dbGz,
  [`${SITE}data/snapshot/${m.points.file}`]: fx.pointsGz,
})

function installer(files: Record<string, Uint8Array | { status: number }>, store = new MemoryFileStore(), over: { online?: boolean; fetch?: FetchLike; gunzip?: (b: Uint8Array) => Promise<Uint8Array> } = {}) {
  return {
    store,
    inst: createWebInstaller({
      files: store,
      fetch: over.fetch ?? serve(files),
      sqlite3: loadSqliteForTests,
      online: () => over.online ?? true,
      baseUri: () => SITE,
      gunzip: over.gunzip,
    }),
  }
}
const asset = { kind: 'asset', dir: 'public/data/snapshot' } as const
const req = (m: Manifest = fx.manifest, source: Parameters<ReturnType<typeof installer>['inst']['stage']>[0]['source'] = asset) => ({ requestId: 'r1', manifest: m, source })

describe('WebInstaller', () => {
  it('AU-WIN-01 stages the snapshot from the site folder with progress for both files, then promote and writeActive make it live [REQ-05][REQ-03]', async () => {
    const { inst, store } = installer(snapshotFiles())
    const seen: StageProgress[] = []
    await inst.stage(req(), (p) => seen.push(p))
    expect(seen.some((p) => p.phase === 'download' && p.file === 'db' && p.done === fx.manifest.db.gzipBytes)).toBe(true)
    expect(seen.some((p) => p.phase === 'download' && p.file === 'points')).toBe(true)
    for (const phase of ['verify', 'unpack', 'check'] as const) expect(seen.some((p) => p.phase === phase)).toBe(true)
    expect(seen.every((p) => p.requestId === 'r1')).toBe(true)
    expect(await inst.readActive()).toBeNull()
    await inst.promote({ manifest: fx.manifest })
    const active = { format: 1 as const, current: activeVersionFor(fx.manifest, 'asset', 5), previous: null, healthyStarts: 0 }
    await inst.writeActive(active)
    expect(await inst.readActive()).toEqual(active)
    expect(await store.keys()).toEqual(['active', manifestKey(fx.manifest.dataVersion), placesKey(fx.manifest.dataVersion), pointsKey(fx.manifest.dataVersion)])
    expect(new Uint8Array(await inst.readPoints(active))).toEqual(fx.points)
    expect(await loadPlacesBytes(store, fx.manifest.dataVersion)).toEqual(fx.db)
  })

  it('AU-WIN-02 from the network the files come from the data address, a missing trailing slash is added [REQ-05]', async () => {
    const log: string[] = []
    const files = {
      'https://data.test/d/manifest.json': new TextEncoder().encode(fx.manifestText),
      [`https://data.test/d/${fx.manifest.db.file}`]: fx.dbGz,
      [`https://data.test/d/${fx.manifest.points.file}`]: fx.pointsGz,
    }
    const { inst } = installer(files, new MemoryFileStore(), { fetch: serve(files, log) })
    await inst.stage(req(fx.manifest, { kind: 'network', baseUrl: 'https://data.test/d' }), () => {})
    expect(log).toEqual([`https://data.test/d/${fx.manifest.db.file}`, `https://data.test/d/${fx.manifest.points.file}`])
  })

  it('AU-WIN-03 a flipped byte in the download is hash-gzip, and nothing stays staged or live [REQ-05]', async () => {
    const files = snapshotFiles()
    const flipped = fx.dbGz.slice()
    flipped[100] = flipped[100]! ^ 0xff
    files[`${SITE}data/snapshot/${fx.manifest.db.file}`] = flipped
    const { inst, store } = installer(files)
    await expect(inst.stage(req(), () => {})).rejects.toMatchObject({ name: 'InstallError', code: 'hash-gzip' })
    expect(await store.keys()).toEqual([])
    expect(await inst.readActive()).toBeNull()
  })

  it('AU-WIN-04 a short or long file is size, with the staged file removed [REQ-05]', async () => {
    for (const bytes of [fx.dbGz.slice(0, fx.dbGz.length - 1), new Uint8Array([...fx.dbGz, 0])]) {
      const files = snapshotFiles()
      files[`${SITE}data/snapshot/${fx.manifest.db.file}`] = bytes
      const { inst, store } = installer(files)
      await expect(inst.stage(req(), () => {})).rejects.toMatchObject({ code: 'size' })
      expect(await store.keys()).toEqual([])
    }
  })

  it('AU-WIN-05 a download whose hash is right but whose unzipped bytes are not the ones the manifest names is hash-raw [REQ-05]', async () => {
    const wrongRaw = new Uint8Array(fx.db.length).fill(5)
    const gz = gzipSync(wrongRaw)
    const m: Manifest = { ...fx.manifest, db: { ...fx.manifest.db, gzipBytes: gz.length, gzipSha256: await sha256Hex(gz) } }
    const files = { ...snapshotFiles(), [`${SITE}data/snapshot/${m.db.file}`]: gz }
    const { inst } = installer(files)
    await expect(inst.stage(req(m), () => {})).rejects.toMatchObject({ code: 'hash-raw' })
    // not a gzip stream at all, with the right gzip hash
    const junk = new Uint8Array(500).fill(9)
    const m2: Manifest = { ...fx.manifest, db: { ...fx.manifest.db, gzipBytes: junk.length, gzipSha256: await sha256Hex(junk) } }
    const { inst: inst2 } = installer({ ...snapshotFiles(), [`${SITE}data/snapshot/${m2.db.file}`]: junk })
    await expect(inst2.stage(req(m2), () => {})).rejects.toMatchObject({ code: 'hash-raw' })
  })

  it('AU-WIN-06 a database that is not the one the manifest describes is db-invalid; a points file likewise is points-invalid [REQ-05]', async () => {
    const { inst } = installer(snapshotFiles())
    const badHash: Manifest = { ...fx.manifest, contentHash: 'e'.repeat(64) }
    await expect(inst.stage(req(badHash), () => {})).rejects.toMatchObject({ code: 'db-invalid' })
    const badCount: Manifest = { ...fx.manifest, counts: { ...fx.manifest.counts, places: fx.manifest.counts.places + 1 } }
    await expect(installer(snapshotFiles()).inst.stage(req(badCount), () => {})).rejects.toMatchObject({ code: 'db-invalid' })
    const badPoints: Manifest = { ...fx.manifest, points: { ...fx.manifest.points, records: fx.manifest.points.records + 1 } }
    await expect(installer(snapshotFiles()).inst.stage(req(badPoints), () => {})).rejects.toMatchObject({ code: 'points-invalid' })
    // a file that is gzip of something that is not a database
    const notDb = gzipSync(new Uint8Array(8192).fill(1))
    const m: Manifest = { ...fx.manifest, db: { ...fx.manifest.db, bytes: 8192, sha256: await sha256Hex(new Uint8Array(8192).fill(1)), gzipBytes: notDb.length, gzipSha256: await sha256Hex(notDb) } }
    await expect(installer({ ...snapshotFiles(), [`${SITE}data/snapshot/${m.db.file}`]: notDb }).inst.stage(req(m), () => {})).rejects.toMatchObject({ code: 'db-invalid' })
  })

  it('AU-WIN-07 HTTP errors, a missing network and a cancel are http, offline and cancelled [REQ-05]', async () => {
    const e404 = installer({}).inst
    await expect(e404.stage(req(), () => {})).rejects.toMatchObject({ code: 'http', detail: '404' })
    const e503 = installer({ [`${SITE}data/snapshot/${fx.manifest.db.file}`]: { status: 503 } }).inst
    await expect(e503.stage(req(), () => {})).rejects.toMatchObject({ code: 'http', detail: '503' })
    const down = installer({}, new MemoryFileStore(), {
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
    }).inst
    await expect(down.stage(req(), () => {})).rejects.toMatchObject({ code: 'offline' })
    // cancel while the request is under way
    const slow = installer({}, new MemoryFileStore(), {
      fetch: async (_url, init) => {
        await new Promise<void>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('AbortError'))))
        throw new Error('unreachable')
      },
    }).inst
    const run = slow.stage(req(), () => {})
    const outcome = run.then(
      () => 'resolved',
      (e: InstallError) => e.code,
    )
    await slow.cancel('r1')
    expect(await outcome).toBe('cancelled')
  })

  it('AU-WIN-08 fetchManifest returns the status as data, and a network failure is offline [REQ-05]', async () => {
    const { inst } = installer(snapshotFiles())
    expect(await inst.fetchManifest(`${SITE}data/snapshot/manifest.json`)).toEqual({ status: 200, text: fx.manifestText })
    expect(await inst.fetchManifest(`${SITE}nope.json`)).toEqual({ status: 404, text: '' })
    const down = installer({}, new MemoryFileStore(), { fetch: async () => Promise.reject(new TypeError('x')) }).inst
    await expect(down.fetchManifest('https://x/manifest.json')).rejects.toMatchObject({ code: 'offline' })
  })

  it('AU-WIN-09 network follows navigator.onLine and is never metered; free space is unlimited [REQ-05]', async () => {
    expect(await installer({}, undefined, { online: false }).inst.network()).toEqual({ connected: false, metered: false })
    expect(await installer({}).inst.network()).toEqual({ connected: true, metered: false })
    expect(await installer({}).inst.freeSpace()).toBe(Number.POSITIVE_INFINITY)
  })

  it('AU-WIN-10 cleanup keeps what it is told to, drops the other versions and any staging, and never touches the pointer or the user database [REQ-05]', async () => {
    const { inst, store } = installer(snapshotFiles())
    const keepActive = activeVersionFor(fx.manifest, 'asset', 1)
    for (const v of [fx.manifest.dataVersion, '2026-01-01.0.aaaaaaaa']) {
      await store.put(placesKey(v), new Uint8Array([1]))
      await store.put(pointsKey(v), new Uint8Array([1]))
      await store.put(manifestKey(v), new Uint8Array([1]))
    }
    await store.put('staging:db', new Uint8Array([1]))
    await store.put('active', new Uint8Array([1]))
    await store.put('me-db', new Uint8Array([1]))
    const r = await inst.cleanup({ dbNames: [keepActive.dbName], pointsFiles: [keepActive.pointsFile] })
    expect(r.removed.sort()).toEqual([manifestKey('2026-01-01.0.aaaaaaaa'), placesKey('2026-01-01.0.aaaaaaaa'), pointsKey('2026-01-01.0.aaaaaaaa'), 'staging:db'].sort())
    expect((await store.keys()).sort()).toEqual(['active', 'me-db', manifestKey(fx.manifest.dataVersion), placesKey(fx.manifest.dataVersion), pointsKey(fx.manifest.dataVersion)].sort())
  })

  it('AU-WIN-11 promote with nothing staged, and a store that cannot be written, are io; the stored database is checked on load [REQ-05]', async () => {
    const { inst, store } = installer(snapshotFiles())
    await expect(inst.promote({ manifest: fx.manifest })).rejects.toMatchObject({ code: 'io' })
    await inst.stage(req(), () => {})
    store.failing = new Error('QuotaExceededError')
    await expect(inst.promote({ manifest: fx.manifest })).rejects.toMatchObject({ code: 'io' })
    store.failing = null
    await inst.promote({ manifest: fx.manifest })
    const tampered = new Uint8Array((await store.get(placesKey(fx.manifest.dataVersion)))!)
    await store.put(placesKey(fx.manifest.dataVersion), gzipSync(new Uint8Array(fx.db.length).fill(2)))
    await expect(loadPlacesBytes(store, fx.manifest.dataVersion)).rejects.toMatchObject({ code: 'hash-raw' })
    void tampered
    await expect(loadPlacesBytes(store, 'no-such')).rejects.toMatchObject({ code: 'io' })
  })

  it('AU-WIN-12 readActive ignores a pointer that is not JSON of the right format [REQ-05]', async () => {
    const { inst, store } = installer({})
    await store.put('active', new TextEncoder().encode('{nope'))
    expect(await inst.readActive()).toBeNull()
    await store.put('active', new TextEncoder().encode('{"format":2}'))
    expect(await inst.readActive()).toBeNull()
    expect(bytesToText(new TextEncoder().encode('é'))).toBe('é')
  })

  it('AU-WIN-13 gunzip gives the same bytes with DecompressionStream and with the fflate fallback [REQ-05]', async () => {
    const withStream = await gunzip(fx.pointsGz)
    expect(withStream).toEqual(fx.points)
    const g = globalThis as { DecompressionStream?: unknown }
    const saved = g.DecompressionStream
    g.DecompressionStream = undefined
    try {
      expect(await gunzip(fx.pointsGz)).toEqual(fx.points)
    } finally {
      g.DecompressionStream = saved
    }
  })
})

describe('the browser storage end to end on fixture v1', () => {
  it('AU-WIN-20 install from the site, open the places database and the points file from what was stored, and mark a place that survives [REQ-05][REQ-09][REQ-03]', async () => {
    const files = snapshotFiles()
    const storage = createBrowserStorage({
      clock: new FakeClock({ nowMs: 1 }),
      sqlite3: loadSqliteForTests,
      idb: null,
      fetch: serve(files),
      baseUri: () => SITE,
      online: () => true,
    })
    const inst = storage.installer
    expect(storage.kind).toBe('web')
    expect(await inst.readActive()).toBeNull()
    await inst.stage({ requestId: 'x', manifest: fx.manifest, source: asset }, () => {})
    await inst.promote({ manifest: fx.manifest })
    const active = { format: 1 as const, current: activeVersionFor(fx.manifest, 'asset', 1), previous: null, healthyStarts: 0 }
    await inst.writeActive(active)
    const places = await storage.openPlaces(active)
    expect(places.info.dataVersion).toBe(fx.manifest.dataVersion)
    expect((await places.box({ la0: 4980000, la1: 6100000, lo0: -1070000, lo1: 200000 }, {}, 5000)).rows).toHaveLength(fx.manifest.counts.places)
    expect(new Uint8Array(await storage.points.load())).toEqual(fx.points)
    const user = await storage.openUser()
    expect(storage.userDbPersistent).toBe(false) // no IndexedDB in this test: the private-window path
    const p = (await places.byNumber(1))!
    await user.setVisited({ placeId: p.id, name: p.name, layer: 'x', lat5: p.lat5, lon5: p.lon5 }, '2026-12-01', 'local', 1)
    expect(await user.visitedIds()).toEqual(new Set([p.id]))
    await storage.flushDb()
  })
})
