// The browser's storage: sqlite-wasm in memory, the snapshot kept in IndexedDB, the user database persisted to
// IndexedDB (data.md section 10). Used by the browser build and the Playwright tests; the phone uses phone.ts.
import type { ActiveState, Clock, DataInstaller, PlacesStore, PointsStore, StorageFactory, UserStore } from '@rocks/core/ports'
import { MemoryFileStore, openIdbFileStore } from './fileStore'
import type { FileStore, IdbFactoryLike } from './fileStore'
import { openPlacesStore } from './places'
import { loadSqlite3, openWasmDb } from './sqlWasm'
import type { Sqlite3Like } from './sqlWasm'
import { createWebInstaller, loadPlacesBytes } from './webInstaller'
import type { FetchLike } from './webInstaller'
import { holdUserLock, openWebUser } from './webUser'
import type { LocksLike, WebUser } from './webUser'

export interface BrowserStorageDeps {
  clock: Pick<Clock, 'now'>
  sqlite3?: () => Promise<Sqlite3Like>
  /** indexedDB, or undefined/null where there is none: then nothing persists. */
  idb?: IdbFactoryLike | null
  locks?: LocksLike | null
  fetch?: FetchLike
  online?: () => boolean
  baseUri?: () => string
  onPageHide?: (fn: () => void) => void
}

/** The browser's StorageFactory with the extras the test seam and the data service use. */
export interface BrowserStorage extends StorageFactory {
  /** Resolves when no persist of the user database is pending (the test seam `flushDb`). */
  flushDb(): Promise<void>
  /** Why the stored user database could not be used (the session runs on an empty one), or null. */
  readonly userDbProblem: Error | null
  readonly installer: DataInstaller
  readonly points: PointsStore
}

export function createBrowserStorage(d: BrowserStorageDeps): BrowserStorage {
  const sqlite3 = d.sqlite3 ?? loadSqlite3
  let filesPromise: Promise<{ files: FileStore; persistent: boolean }> | null = null
  /** IndexedDB if it opens, else a Map that lives as long as the page (a private window). */
  const getFiles = (): Promise<{ files: FileStore; persistent: boolean }> =>
    (filesPromise ??= openIdbFileStore(d.idb).then(
      (files) => ({ files, persistent: true }),
      () => ({ files: new MemoryFileStore() as FileStore, persistent: false }),
    ))

  const installerFor = async (): Promise<DataInstaller> => {
    const { files } = await getFiles()
    return createWebInstaller({
      files,
      fetch: d.fetch ?? ((url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<FetchLike>),
      sqlite3,
      online: d.online ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine)),
      baseUri: d.baseUri ?? (() => (typeof document === 'undefined' ? 'http://localhost/' : document.baseURI)),
    })
  }
  let installerPromise: Promise<DataInstaller> | null = null
  const lazyInstaller = (): Promise<DataInstaller> => (installerPromise ??= installerFor())

  // The installer port is synchronous to obtain but its files open asynchronously: every method waits for them.
  const installer: DataInstaller = {
    kind: 'web',
    network: async () => (await lazyInstaller()).network(),
    freeSpace: async () => (await lazyInstaller()).freeSpace(),
    fetchManifest: async (url) => (await lazyInstaller()).fetchManifest(url),
    readActive: async () => (await lazyInstaller()).readActive(),
    stage: async (req, onProgress) => (await lazyInstaller()).stage(req, onProgress),
    promote: async (v) => (await lazyInstaller()).promote(v),
    writeActive: async (next) => (await lazyInstaller()).writeActive(next),
    cleanup: async (keep) => (await lazyInstaller()).cleanup(keep),
    cancel: async (id) => (await lazyInstaller()).cancel(id),
    readPoints: async (a) => (await lazyInstaller()).readPoints(a),
  }

  let web: WebUser | null = null
  let userPersistent = true
  const out: BrowserStorage = {
    kind: 'web',
    get userDbPersistent() {
      return userPersistent
    },
    get userDbProblem() {
      return web?.problem ?? null
    },
    installer,
    points: {
      async load(): Promise<ArrayBuffer> {
        const a = await installer.readActive()
        if (a === null) throw new Error('there is no installed data to read the points from')
        return installer.readPoints(a)
      },
    },
    async openPlaces(active: ActiveState): Promise<PlacesStore> {
      const { files } = await getFiles()
      const bytes = await loadPlacesBytes(files, active.current.dataVersion)
      const db = openWasmDb(await sqlite3(), { bytes, readOnly: true })
      try {
        return await openPlacesStore(db, { contentHash: active.current.contentHash, places: active.current.places })
      } catch (e) {
        await db.close().catch(() => undefined)
        throw e
      }
    },
    async openUser(): Promise<UserStore> {
      const { files, persistent } = await getFiles()
      web = await openWebUser({
        sqlite3: await sqlite3(),
        files: persistent ? files : null,
        locks: d.locks,
        clock: d.clock,
        onPageHide: d.onPageHide,
      })
      userPersistent = web.persistent
      return web.user
    },
    async flushDb() {
      await web?.flush()
    },
  }
  return out
}

export { holdUserLock }
