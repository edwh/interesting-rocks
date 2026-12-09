// WebInstaller: DataInstaller for the browser (data.md 10 and 11.1). It fetches the snapshot from the site's own
// /data/snapshot/ files or the configured data address, verifies sizes and both SHA-256 values, gunzips with
// DecompressionStream (fflate where it is missing), checks the database and the points file, keeps the downloaded
// .gz bytes in the file store and an `active` pointer. No resume: an interrupted download starts again.
import { gunzipSync } from 'fflate'
import { checkMeta, checkPointsAgainst } from '@rocks/core/data'
import { InstallError } from '@rocks/core/ports'
import type { ActiveState, DataInstaller, Manifest, StageProgress, StageRequest } from '@rocks/core/ports'
import type { FileStore } from './fileStore'
import { bytesToText, textToBytes } from './fileStore'
import { openWasmDb } from './sqlWasm'
import type { Sqlite3Like } from './sqlWasm'

/** The part of a fetch Response used. */
export interface FetchResponseLike {
  status: number
  ok: boolean
  arrayBuffer(): Promise<ArrayBuffer>
  text(): Promise<string>
  body?: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> } } | null
}
export type FetchLike = (url: string, init?: { signal?: AbortSignal; cache?: 'no-store' }) => Promise<FetchResponseLike>

export const sha256Hex = async (bytes: Uint8Array): Promise<string> => {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer))
  let s = ''
  for (const b of digest) s += b.toString(16).padStart(2, '0')
  return s
}

/** gunzip with DecompressionStream, or fflate where the browser has none. */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const DS = (globalThis as { DecompressionStream?: new (f: 'gzip') => { writable: WritableStream; readable: ReadableStream<Uint8Array> } }).DecompressionStream
  if (DS === undefined) return gunzipSync(bytes)
  const stream = new Blob([bytes as unknown as ArrayBuffer]).stream().pipeThrough(new DS('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export interface WebInstallerDeps {
  /** null: no IndexedDB; the files live for this page only. */
  files: FileStore
  fetch: FetchLike
  sqlite3: () => Promise<Sqlite3Like>
  /** navigator.onLine. */
  online: () => boolean
  /** Where the site's own files are: document.baseURI. */
  baseUri: () => string
  /** Injected for tests; defaults to gunzip above. */
  gunzip?: (bytes: Uint8Array) => Promise<Uint8Array>
  /**
   * Given each file's unzipped bytes once they have passed every check, before staging goes on (the iPhone's installer
   * writes them where the SQLite plugin reads them, iosInstaller.ts). A throw fails the stage.
   */
  onVerified?: (file: 'db' | 'points', raw: Uint8Array, manifest: Manifest) => Promise<void>
}

const ACTIVE_KEY = 'active'
const stagingKey = (file: 'db' | 'points') => `staging:${file}`
const stagingManifestKey = 'staging:manifest'
export const placesKey = (v: string) => `places:${v}`
export const pointsKey = (v: string) => `points:${v}`
export const manifestKey = (v: string) => `manifest:${v}`

async function readAll(res: FetchResponseLike, onBytes: (done: number) => void): Promise<Uint8Array> {
  const reader = res.body?.getReader()
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer())
    onBytes(buf.length)
    return buf
  }
  const parts: Uint8Array[] = []
  let done = 0
  for (;;) {
    const r = await reader.read()
    if (r.done) break
    if (r.value) {
      parts.push(r.value)
      done += r.value.length
      onBytes(done)
    }
  }
  const out = new Uint8Array(done)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function createWebInstaller(d: WebInstallerDeps): DataInstaller {
  const unzip = d.gunzip ?? gunzip
  const aborts = new Map<string, AbortController>()
  const ioError = (e: unknown, what: string): InstallError =>
    e instanceof InstallError ? e : new InstallError('io', `${what}: ${e instanceof Error ? e.message : String(e)}`)

  /** Where this request's files are served: the site's own folder, or the data address. */
  function sourceBase(src: StageRequest['source']): string {
    if (src.kind === 'network') return src.baseUrl.endsWith('/') ? src.baseUrl : `${src.baseUrl}/`
    // 'public/data/snapshot' in the APK is /data/snapshot/ on the site
    const dir = src.dir.replace(/^public\//, '').replace(/^\/+|\/+$/g, '')
    return new URL(`${dir}/`, d.baseUri()).href
  }

  async function fetchFile(url: string, signal: AbortSignal): Promise<FetchResponseLike> {
    let res: FetchResponseLike
    try {
      res = await d.fetch(url, { signal })
    } catch (e) {
      if (signal.aborted) throw new InstallError('cancelled', 'cancelled')
      throw new InstallError('offline', e instanceof Error ? e.message : String(e))
    }
    if (!res.ok) throw new InstallError('http', String(res.status))
    return res
  }

  async function stageOne(
    req: StageRequest,
    file: 'db' | 'points',
    base: string,
    signal: AbortSignal,
    onProgress: (p: StageProgress) => void,
  ): Promise<void> {
    const m = req.manifest
    const f = file === 'db' ? m.db : m.points
    const progress = (phase: StageProgress['phase'], done: number, total: number) => onProgress({ requestId: req.requestId, phase, file, done, total })
    const res = await fetchFile(base + f.file, signal)
    let gz: Uint8Array
    try {
      gz = await readAll(res, (done) => progress('download', done, f.gzipBytes))
    } catch (e) {
      if (signal.aborted) throw new InstallError('cancelled', 'cancelled')
      throw new InstallError('io', e instanceof Error ? e.message : String(e))
    }
    if (gz.length !== f.gzipBytes) throw new InstallError('size', `${f.file} is ${gz.length} bytes, the manifest says ${f.gzipBytes}`)
    progress('verify', 0, f.gzipBytes)
    if ((await sha256Hex(gz)) !== f.gzipSha256) throw new InstallError('hash-gzip', `${f.file} does not match its download hash`)
    progress('unpack', 0, f.bytes)
    let raw: Uint8Array
    try {
      raw = await unzip(gz)
    } catch (e) {
      throw new InstallError('hash-raw', `${f.file} is not a valid gzip stream: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (raw.length !== f.bytes || (await sha256Hex(raw)) !== f.sha256) throw new InstallError('hash-raw', `${f.file} unzipped does not match its hash`)
    progress('check', 0, 1)
    await check(file, raw, m)
    if (d.onVerified) await d.onVerified(file, raw, m)
    await d.files.put(stagingKey(file), gz)
    progress('check', 1, 1)
  }

  async function check(file: 'db' | 'points', raw: Uint8Array, m: Manifest): Promise<void> {
    if (file === 'points') {
      const problem = checkPointsAgainst(raw, { contentHash: m.contentHash, places: m.points.records })
      if (problem !== null) throw new InstallError('points-invalid', problem)
      return
    }
    let opened: ReturnType<typeof openWasmDb> | null = null
    try {
      const db = openWasmDb(await d.sqlite3(), { bytes: raw, readOnly: true })
      opened = db
      const pragma = async (name: string) => String(Object.values((await db.all(`PRAGMA ${name}`))[0] ?? {})[0])
      if ((await pragma('application_id')) !== '1230130003') throw new Error('application_id is not IRKS')
      if ((await pragma('user_version')) !== String(m.schemaVersion)) throw new Error('user_version is not the schema version')
      if ((await pragma('quick_check')) !== 'ok') throw new Error('quick_check failed')
      const meta = Object.fromEntries((await db.all<{ key: string; value: string }>('SELECT key, value FROM meta LIMIT 100')).map((r) => [r.key, r.value]))
      const problem = checkMeta(meta, { contentHash: m.contentHash, places: m.counts.places })
      if (problem !== null) throw new Error(problem)
      const n = Number((await db.all<{ c: number }>('SELECT COUNT(*) AS c FROM places LIMIT 1'))[0]?.c)
      if (n !== m.counts.places) throw new Error(`${n} places, the manifest says ${m.counts.places}`)
    } catch (e) {
      throw new InstallError('db-invalid', e instanceof Error ? e.message : String(e))
    } finally {
      await opened?.close()
    }
  }

  return {
    kind: 'web',
    async network() {
      return { connected: d.online(), metered: false }
    },
    async freeSpace() {
      return Number.POSITIVE_INFINITY
    },
    async fetchManifest(url) {
      try {
        const res = await d.fetch(url, { cache: 'no-store' })
        return { status: res.status, text: res.ok ? await res.text() : '' }
      } catch (e) {
        throw new InstallError('offline', e instanceof Error ? e.message : String(e))
      }
    },
    async readActive() {
      const bytes = await d.files.get(ACTIVE_KEY)
      if (bytes === null) return null
      try {
        const v = JSON.parse(bytesToText(bytes)) as ActiveState
        return v && v.format === 1 && v.current ? v : null
      } catch {
        return null
      }
    },
    async stage(req, onProgress) {
      const abort = new AbortController()
      aborts.set(req.requestId, abort)
      try {
        const base = sourceBase(req.source)
        await stageOne(req, 'db', base, abort.signal, onProgress)
        await stageOne(req, 'points', base, abort.signal, onProgress)
        await d.files.put(stagingManifestKey, textToBytes(JSON.stringify(req.manifest)))
      } catch (e) {
        await d.files.delete(stagingKey('db')).catch(() => undefined)
        await d.files.delete(stagingKey('points')).catch(() => undefined)
        throw e instanceof InstallError ? e : ioError(e, 'staging')
      } finally {
        aborts.delete(req.requestId)
      }
    },
    async promote(v) {
      const m = v.manifest
      const db = await d.files.get(stagingKey('db'))
      const pts = await d.files.get(stagingKey('points'))
      if (db === null || pts === null) throw new InstallError('io', 'nothing is staged')
      try {
        await d.files.put(placesKey(m.dataVersion), db)
        await d.files.put(pointsKey(m.dataVersion), pts)
        await d.files.put(manifestKey(m.dataVersion), textToBytes(JSON.stringify(m)))
        await d.files.delete(stagingKey('db'))
        await d.files.delete(stagingKey('points'))
        await d.files.delete(stagingManifestKey)
      } catch (e) {
        throw ioError(e, 'promoting')
      }
    },
    async writeActive(next) {
      try {
        await d.files.put(ACTIVE_KEY, textToBytes(JSON.stringify(next)))
      } catch (e) {
        throw ioError(e, 'writing the active pointer')
      }
    },
    async cleanup(keep) {
      const wantedPlaces = new Set(keep.dbNames)
      const wantedPoints = new Set(keep.pointsFiles)
      const removed: string[] = []
      for (const key of await d.files.keys()) {
        if (key === ACTIVE_KEY || key === 'me-db') continue
        if (key.startsWith('staging:')) {
          await d.files.delete(key)
          removed.push(key)
          continue
        }
        const colon = key.indexOf(':')
        const kind = key.slice(0, colon)
        const version = key.slice(colon + 1)
        // names the app keeps are the `dbName` and `pointsFile` of active.json, which derive from the data version
        const dbName = 'places_' + version.replace(/[^0-9a-z]/g, '_')
        const pointsFile = `points/places-${version}.pts`
        const keepIt = kind === 'places' || kind === 'manifest' ? wantedPlaces.has(dbName) : kind === 'points' ? wantedPoints.has(pointsFile) : true
        if (!keepIt) {
          await d.files.delete(key)
          removed.push(key)
        }
      }
      return { removed }
    },
    async cancel(requestId) {
      aborts.get(requestId)?.abort()
    },
    async readPoints(a) {
      const gz = await d.files.get(pointsKey(a.current.dataVersion))
      if (gz === null) throw new InstallError('io', 'the points file is not stored')
      const raw = await unzip(gz)
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
    },
  }
}

/** The raw places database for an active version: stored .gz, unzipped and verified against the manifest kept with it. */
export async function loadPlacesBytes(files: FileStore, dataVersion: string, unzip: (b: Uint8Array) => Promise<Uint8Array> = gunzip): Promise<Uint8Array> {
  const gz = await files.get(placesKey(dataVersion))
  const mText = await files.get(manifestKey(dataVersion))
  if (gz === null || mText === null) throw new InstallError('io', `the places database ${dataVersion} is not stored`)
  const m = JSON.parse(bytesToText(mText)) as Manifest
  const raw = await unzip(gz)
  if (raw.length !== m.db.bytes || (await sha256Hex(raw)) !== m.db.sha256) throw new InstallError('hash-raw', 'the stored places database does not match its hash')
  return raw
}
