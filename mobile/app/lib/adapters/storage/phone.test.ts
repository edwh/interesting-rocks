import { describe, expect, it } from 'vitest'
import { FakeClock, InstallError } from '@rocks/core/ports'
import type { Manifest, StageProgress } from '@rocks/core/ports'
import { createNativeInstaller, createNativeStorage, toInstallError } from './phone'
import type { IrDataLike } from './phone'
import { buildFixture } from './testing/fixtures'
import { FakeSqlitePlugin } from './testing/fakePlugin'
import { loadSqliteForTests } from './testing/loadSqlite'
import { activeVersionFor } from '@rocks/core/data'

/** A scripted ir-data plugin that records every call. */
function plugin() {
  const calls: string[] = []
  const listeners: Array<(p: StageProgress) => void> = []
  const removed: number[] = []
  const state = { stageError: null as unknown, active: null as unknown, pointsOk: true }
  const p: IrDataLike = {
    network: async () => (calls.push('network'), { connected: true, metered: true }),
    freeSpace: async () => (calls.push('freeSpace'), { bytes: 1234 }),
    fetchManifest: async ({ url }) => {
      calls.push(`fetchManifest ${url}`)
      if (url.includes('offline')) throw { code: 'offline', message: 'no route' }
      return { status: 404, text: '' }
    },
    readActive: async () => ({ active: state.active as never }),
    stage: async (req) => {
      calls.push(`stage ${req.requestId}`)
      for (const l of [...listeners]) {
        l({ requestId: 'other', phase: 'download', file: 'db', done: 1, total: 2 })
        l({ requestId: req.requestId, phase: 'download', file: 'db', done: 2, total: 2 })
      }
      if (state.stageError) throw state.stageError
    },
    promote: async (o) => void calls.push(`promote ${o.manifest.dataVersion}`),
    writeActive: async ({ next }) => void calls.push(`writeActive ${next.current.dataVersion}`),
    cleanup: async ({ keep }) => (calls.push(`cleanup ${keep.dbNames.join(',')}`), { removed: ['x'] }),
    cancel: async ({ requestId }) => void calls.push(`cancel ${requestId}`),
    pointsPath: async ({ pointsFile }) => ({ path: `/data/${pointsFile}` }),
    addListener: async (_name, l) => {
      listeners.push(l)
      return { remove: async () => void removed.push(listeners.indexOf(l)) }
    },
  }
  return { p, calls, listeners, removed, state }
}

const manifest = (): Manifest => buildFixture('v1').manifest

describe('the native installer wrapper over the ir-data plugin', () => {
  const make = (pl: ReturnType<typeof plugin>, fetched: string[] = []) =>
    createNativeInstaller({
      plugin: pl.p,
      convertFileSrc: (path) => `https://localhost/_capacitor_file_${path}`,
      fetchFile: async (url) => (fetched.push(url), { ok: pl.state.pointsOk, status: pl.state.pointsOk ? 200 : 500, arrayBuffer: async () => new ArrayBuffer(8) }),
    })

  it('AU-INS-01 network, free space, active, promote, writeActive, cleanup and cancel pass straight through with the plugin argument shapes [REQ-05]', async () => {
    const pl = plugin()
    const i = make(pl)
    expect(i.kind).toBe('native')
    expect(await i.network()).toEqual({ connected: true, metered: true })
    expect(await i.freeSpace()).toBe(1234)
    pl.state.active = { format: 1, current: activeVersionFor(manifest(), 'asset', 1), previous: null, healthyStarts: 0 }
    expect((await i.readActive())!.current.dataVersion).toBe(manifest().dataVersion)
    pl.state.active = null
    expect(await i.readActive()).toBeNull()
    await i.promote({ manifest: manifest() })
    await i.writeActive({ format: 1, current: activeVersionFor(manifest(), 'asset', 1), previous: null, healthyStarts: 0 })
    expect(await i.cleanup({ dbNames: ['a'], pointsFiles: [] })).toEqual({ removed: ['x'] })
    await i.cancel('req-1')
    expect(pl.calls.filter((c) => !c.startsWith('fetch'))).toEqual(['network', 'freeSpace', `promote ${manifest().dataVersion}`, `writeActive ${manifest().dataVersion}`, 'cleanup a', 'cancel req-1'])
  })

  it('AU-INS-02 fetchManifest returns an HTTP status as data and turns a plugin failure into an InstallError [REQ-05]', async () => {
    const i = make(plugin())
    expect(await i.fetchManifest('https://x.invalid/manifest.json')).toEqual({ status: 404, text: '' })
    await expect(i.fetchManifest('https://offline.invalid/manifest.json')).rejects.toMatchObject({ name: 'InstallError', code: 'offline', detail: 'no route' })
  })

  it('AU-INS-03 stage passes only the progress of its own request and removes its listener afterwards, whether it succeeds or fails [REQ-05]', async () => {
    const pl = plugin()
    const i = make(pl)
    const seen: StageProgress[] = []
    await i.stage({ requestId: 'r1', manifest: manifest(), source: { kind: 'asset', dir: 'public/data/snapshot' } }, (p) => seen.push(p))
    expect(seen.map((s) => [s.requestId, s.done])).toEqual([['r1', 2]])
    expect(pl.removed).toHaveLength(1)
    pl.state.stageError = { code: 'hash-gzip', message: 'differs' }
    await expect(i.stage({ requestId: 'r2', manifest: manifest(), source: { kind: 'network', baseUrl: 'https://x/' } }, () => {})).rejects.toMatchObject({ code: 'hash-gzip', detail: 'differs' })
    expect(pl.removed).toHaveLength(2)
  })

  it('AU-INS-04 an error the plugin does not name becomes io, a known code is kept, an InstallError passes unchanged [REQ-05]', () => {
    expect(toInstallError({ message: 'weird' })).toMatchObject({ code: 'io', detail: 'weird' })
    expect(toInstallError({ code: 'not-a-code', message: 'm' }).code).toBe('io')
    expect(toInstallError(new Error('plain'))).toMatchObject({ code: 'io', detail: 'plain' })
    expect(toInstallError('text')).toMatchObject({ code: 'io', detail: 'text' })
    for (const code of ['offline', 'timeout', 'http', 'size', 'hash-gzip', 'hash-raw', 'no-space', 'db-invalid', 'points-invalid', 'cancelled', 'io']) {
      expect(toInstallError({ code, message: 'x' }).code).toBe(code)
    }
    const e = new InstallError('size', 'x')
    expect(toInstallError(e)).toBe(e)
  })

  it('AU-INS-05 readPoints reads the live points file through the WebView address of its path, and fails with io if it cannot [REQ-05]', async () => {
    const pl = plugin()
    const fetched: string[] = []
    const i = make(pl, fetched)
    const a = { format: 1 as const, current: activeVersionFor(manifest(), 'network', 1), previous: null, healthyStarts: 1 }
    expect((await i.readPoints(a)).byteLength).toBe(8)
    expect(fetched).toEqual([`https://localhost/_capacitor_file_/data/${a.current.pointsFile}`])
    pl.state.pointsOk = false
    await expect(i.readPoints(a)).rejects.toMatchObject({ code: 'io' })
  })
})

describe('the native storage factory', () => {
  it('AU-INS-10 openPlaces opens the connection the active pointer names, read-only, and checks it against the pointer [REQ-05]', async () => {
    const sqlite = await loadSqliteForTests()
    const plug = new FakeSqlitePlugin(sqlite)
    const fx = buildFixture('v1')
    const active = { format: 1 as const, current: activeVersionFor(fx.manifest, 'asset', 1), previous: null, healthyStarts: 0 }
    plug.install(active.current.dbName, fx.db)
    const storage = createNativeStorage({ facade: plug, clock: new FakeClock({ nowMs: 4242 }) })
    expect(storage.kind).toBe('native')
    expect(storage.userDbPersistent).toBe(true)
    const places = await storage.openPlaces(active)
    expect(places.info.dataVersion).toBe(fx.manifest.dataVersion)
    expect(plug.log.find((c) => c.op === 'createConnection')).toMatchObject({ name: active.current.dbName, params: [false, 'no-encryption', 1, true] })
    await places.close()
    // a pointer that does not match the file is refused and the connection is closed again
    const wrong = { ...active, current: { ...active.current, contentHash: 'f'.repeat(64) } }
    await expect(storage.openPlaces(wrong)).rejects.toThrow(/content_hash/)
    expect(plug.log.at(-1)!.op).toBe('closeConnection')
  })

  it('AU-INS-11 openUser opens the connection me read-write and migrates it with the injected clock [REQ-09]', async () => {
    const plug = new FakeSqlitePlugin(await loadSqliteForTests())
    const storage = createNativeStorage({ facade: plug, clock: new FakeClock({ nowMs: 4242 }) })
    const user = await storage.openUser()
    expect(plug.log.find((c) => c.op === 'createConnection')).toMatchObject({ name: 'me', params: [false, 'no-encryption', 1, false] })
    await user.setSetting('a', '1')
    expect(await user.getSetting('a')).toBe('1')
    const applied = await plug.databaseFor('me', false).all('SELECT applied_at FROM schema_migrations LIMIT 9')
    expect(applied).toEqual([{ applied_at: 4242 }, { applied_at: 4242 }, { applied_at: 4242 }, { applied_at: 4242 }, { applied_at: 4242 }, { applied_at: 4242 }, { applied_at: 4242 }])
  })
})
