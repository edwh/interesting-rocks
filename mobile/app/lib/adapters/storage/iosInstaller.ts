// The iPhone's DataInstaller (decision I-22, data.md 11.1 adapted): the `ir-data` plugin is Android only, and the first
// iPhone build has no Swift of our own, so the install runs in the web view and the files go where the SQLite plugin
// opens them. The downloading and every check are the browser's (WebInstaller: sizes, both SHA-256 values, gunzip, the
// database checked with sqlite-wasm, the points header); the verified bytes are then written with the Filesystem plugin:
//
//   Library/CapacitorDatabase/places_<v'>SQLite.db        the places database, opened read-only by the SQLite plugin
//   Library/CapacitorDatabase/ir-data/active.json         the pointer (data.md 11.2)
//   Library/CapacitorDatabase/ir-data/points/places-<v>.pts
//   Library/CapacitorDatabase/ir-data/staging/            verified files not yet live
//
// The SQLite plugin is told to keep its databases in Library/CapacitorDatabase (capacitor.config.ts
// iosDatabaseLocation), a folder it creates excluded from iCloud backup, so the 40 MB of places that can be installed
// again are never backed up (Apple's storage guidelines). Differences from Android, each written down in
// docs/app/ios-release.md: no resume (an interrupted download starts again), no free-space reading (there is no plugin
// for it), and the pointer is replaced by remove-then-rename, so a stop between the two leaves `active.json.tmp`, which
// readActive takes.
import { dbNameFor, pointsFileFor } from '@rocks/core/data'
import { InstallError } from '@rocks/core/ports'
import type { ActiveState, DataInstaller, Manifest } from '@rocks/core/ports'
import type { FileStore } from './fileStore'
import { createWebInstaller } from './webInstaller'
import type { FetchLike } from './webInstaller'
import type { Sqlite3Like } from './sqlWasm'

/** The SQLite plugin's database folder, relative to the app's Library folder (capacitor.config.ts iosDatabaseLocation). */
export const IOS_DB_DIR = 'CapacitorDatabase'
/** Our own files, inside the same folder so that they are out of iCloud backup too. */
export const IOS_DATA_DIR = `${IOS_DB_DIR}/ir-data`
const ACTIVE = `${IOS_DATA_DIR}/active.json`
const ACTIVE_TMP = `${ACTIVE}.tmp`
const STAGING = `${IOS_DATA_DIR}/staging`
const PLACES_FILE = /^places_[0-9a-z_]+SQLite\.db(-journal|-wal|-shm)?$/

/** What the installer uses of the Filesystem plugin; every path is relative to the app's Library folder. */
export interface IosFiles {
  /** null when there is no such file. */
  readText(path: string): Promise<string | null>
  writeText(path: string, text: string): Promise<void>
  /** Creates the folders on the way. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>
  /** Fails when `from` is missing. The folder of `to` must exist. */
  rename(from: string, to: string): Promise<void>
  /** Quiet when there is no such file. */
  remove(path: string): Promise<void>
  /** Creates the folder and its parents; quiet when it exists. */
  mkdir(path: string): Promise<void>
  /** The names in a folder; [] when it does not exist. */
  list(dir: string): Promise<string[]>
  /** The address the web view fetches the file from (Capacitor.convertFileSrc of its file URL). */
  url(path: string): Promise<string>
}

export interface IosInstallerDeps {
  files: IosFiles
  fetch: FetchLike
  sqlite3: () => Promise<Sqlite3Like>
  /** @capacitor/network: connected, and metered when the connection is a mobile one. */
  network: () => Promise<{ connected: boolean; metered: boolean }>
  /** document.baseURI: the bundled snapshot is the app's own /data/snapshot/ folder. */
  baseUri: () => string
  gunzip?: (bytes: Uint8Array) => Promise<Uint8Array>
}

/** The file of the places database the SQLite plugin opens for the connection `dbName`. */
export const iosDbPath = (dbName: string): string => `${IOS_DB_DIR}/${dbName}SQLite.db`
const stagingPath = (file: 'db' | 'points', m: Manifest): string => `${STAGING}/${m.dataVersion}.${file === 'db' ? 'db' : 'pts'}`

/** The web installer keeps the downloaded bytes in a FileStore; here nothing is kept there: the files are the store. */
const NOWHERE: FileStore = {
  get: async () => null,
  put: async () => undefined,
  delete: async () => undefined,
  keys: async () => [],
}

export function createIosInstaller(d: IosInstallerDeps): DataInstaller {
  const f = d.files
  const web = createWebInstaller({
    files: NOWHERE,
    fetch: d.fetch,
    sqlite3: d.sqlite3,
    online: () => true,
    baseUri: d.baseUri,
    gunzip: d.gunzip,
    onVerified: (file, raw, m) => f.writeBytes(stagingPath(file, m), raw),
  })
  const io = (e: unknown, what: string): InstallError =>
    e instanceof InstallError ? e : new InstallError('io', `${what}: ${e instanceof Error ? e.message : String(e)}`)

  async function clearStaging(): Promise<string[]> {
    const removed: string[] = []
    for (const name of await f.list(STAGING)) {
      await f.remove(`${STAGING}/${name}`)
      removed.push(`staging/${name}`)
    }
    return removed
  }

  function parseActive(text: string | null): ActiveState | null {
    if (text === null) return null
    try {
      const v = JSON.parse(text) as ActiveState
      return v && v.format === 1 && v.current ? v : null
    } catch {
      return null
    }
  }

  async function readActive(): Promise<ActiveState | null> {
    return parseActive(await f.readText(ACTIVE)) ?? parseActive(await f.readText(ACTIVE_TMP))
  }

  return {
    kind: 'native',
    network: () => d.network(),
    async freeSpace() {
      // no plugin reads it without Swift of our own; a full phone fails the write and the install says so
      return Number.POSITIVE_INFINITY
    },
    fetchManifest: (url) => web.fetchManifest(url),
    readActive,
    async stage(req, onProgress) {
      try {
        await clearStaging()
        await web.stage(req, onProgress)
      } catch (e) {
        await clearStaging().catch(() => undefined)
        throw io(e, 'staging')
      }
    },
    async promote(v) {
      const m = v.manifest
      const dbName = dbNameFor(m.dataVersion)
      const active = await readActive()
      if (!v.force && active !== null && active.current.dbName === dbName) {
        throw new InstallError('io', `${dbName} is the active places database; it is replaced only to repair it`)
      }
      const pointsPath = `${IOS_DATA_DIR}/${pointsFileFor(m.dataVersion)}`
      try {
        await f.mkdir(`${IOS_DATA_DIR}/points`)
        for (const suffix of ['', '-journal', '-wal', '-shm']) await f.remove(iosDbPath(dbName) + suffix)
        await f.rename(stagingPath('db', m), iosDbPath(dbName))
        await f.remove(pointsPath)
        await f.rename(stagingPath('points', m), pointsPath)
      } catch (e) {
        throw io(e, 'promoting')
      }
    },
    async writeActive(next) {
      try {
        await f.writeText(ACTIVE_TMP, JSON.stringify(next))
        await f.remove(ACTIVE)
        await f.rename(ACTIVE_TMP, ACTIVE)
      } catch (e) {
        throw io(e, 'writing the active pointer')
      }
    },
    async cleanup(keep) {
      const removed = await clearStaging()
      const dbs = new Set(keep.dbNames)
      for (const name of await f.list(IOS_DB_DIR)) {
        if (!PLACES_FILE.test(name)) continue
        if (dbs.has(name.replace(/SQLite\.db(-journal|-wal|-shm)?$/, ''))) continue
        await f.remove(`${IOS_DB_DIR}/${name}`)
        removed.push(name)
      }
      const points = new Set(keep.pointsFiles)
      for (const name of await f.list(`${IOS_DATA_DIR}/points`)) {
        if (points.has(`points/${name}`)) continue
        await f.remove(`${IOS_DATA_DIR}/points/${name}`)
        removed.push(`points/${name}`)
      }
      return { removed }
    },
    cancel: (requestId) => web.cancel(requestId),
    async readPoints(a) {
      // read by the web view from its file address, so the points never cross the bridge as text
      const url = await f.url(`${IOS_DATA_DIR}/${a.current.pointsFile}`)
      let r
      try {
        r = await d.fetch(url)
      } catch (e) {
        throw io(e, 'reading the points file')
      }
      if (!r.ok) throw new InstallError('io', `the points file answered ${r.status}`)
      return r.arrayBuffer()
    },
  }
}

/** Bytes as base64, in slices, for the Filesystem plugin (it takes binary data only as base64 text). */
export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** The part of @capacitor/filesystem used, so the files can be faked in tests. */
export interface FilesystemLike {
  readFile(o: { path: string; directory: string; encoding: string }): Promise<{ data: string | Blob }>
  writeFile(o: { path: string; directory: string; data: string; encoding?: string; recursive?: boolean }): Promise<unknown>
  appendFile(o: { path: string; directory: string; data: string }): Promise<void>
  rename(o: { from: string; to: string; directory: string; toDirectory: string }): Promise<void>
  deleteFile(o: { path: string; directory: string }): Promise<void>
  mkdir(o: { path: string; directory: string; recursive: boolean }): Promise<void>
  readdir(o: { path: string; directory: string }): Promise<{ files: Array<{ name: string } | string> }>
  getUri(o: { path: string; directory: string }): Promise<{ uri: string }>
}

/** Raw bytes go over the bridge in slices of this size (1 MiB, about 1.4 MB of base64 a call). */
export const WRITE_SLICE = 1 << 20

/** IosFiles over the Filesystem plugin, in the app's Library folder. */
export function filesOverFilesystem(fs: FilesystemLike, convertFileSrc: (uri: string) => string): IosFiles {
  const directory = 'LIBRARY'
  const exists = async (path: string): Promise<boolean> => {
    try {
      await fs.readdir({ path: path.split('/').slice(0, -1).join('/'), directory }).then((r) => {
        const name = path.split('/').pop()
        if (!r.files.some((x) => (typeof x === 'string' ? x : x.name) === name)) throw new Error('missing')
      })
      return true
    } catch {
      return false
    }
  }
  return {
    async readText(path) {
      if (!(await exists(path))) return null
      const r = await fs.readFile({ path, directory, encoding: 'utf8' })
      return typeof r.data === 'string' ? r.data : await r.data.text()
    },
    async writeText(path, text) {
      await fs.writeFile({ path, directory, data: text, encoding: 'utf8', recursive: true })
    },
    async writeBytes(path, bytes) {
      await fs.writeFile({ path, directory, data: toBase64(bytes.subarray(0, WRITE_SLICE)), recursive: true })
      for (let at = WRITE_SLICE; at < bytes.length; at += WRITE_SLICE) {
        await fs.appendFile({ path, directory, data: toBase64(bytes.subarray(at, at + WRITE_SLICE)) })
      }
    },
    async rename(from, to) {
      await fs.rename({ from, to, directory, toDirectory: directory })
    },
    async remove(path) {
      if (await exists(path)) await fs.deleteFile({ path, directory })
    },
    async mkdir(path) {
      try {
        await fs.mkdir({ path, directory, recursive: true })
      } catch (e) {
        if (!(await fs.readdir({ path, directory }).then(() => true, () => false))) throw e
      }
    },
    async list(dir) {
      try {
        return (await fs.readdir({ path: dir, directory })).files.map((x) => (typeof x === 'string' ? x : x.name))
      } catch {
        return []
      }
    },
    async url(path) {
      return convertFileSrc((await fs.getUri({ path, directory })).uri)
    },
  }
}
