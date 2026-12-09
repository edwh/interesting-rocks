// The phone's storage: the SQLite plugin for the databases and the `ir-data` plugin for installing and updating the
// data files (data.md 8.4 and 11.1); on an iPhone, the installer of iosInstaller.ts in place of `ir-data` (I-22).
// The only file of this folder that imports a Capacitor package (architecture R3);
// the plugins are loaded when storage is first used, so the browser build never pulls them in.
import type { ActiveState, Clock, DataInstaller, PlacesStore, StageProgress, StorageFactory, UserStore } from '@rocks/core/ports'
import { InstallError } from '@rocks/core/ports'
import type { InstallErrorCode } from '@rocks/core/ports'
import { createIosInstaller, filesOverFilesystem } from './iosInstaller'
import type { FilesystemLike } from './iosInstaller'
import { openNativeDb } from './nativeDb'
import type { NativeFacade } from './nativeDb'
import type { FetchLike } from './webInstaller'
import { openPlacesStore } from './places'
import { openUserStore } from './user'

/** The connection name of the user database; the plugin appends `SQLite.db` (data.md 6.1). */
export const USER_DB_NAME = 'me'

/** What the app uses of the `ir-data` plugin (mobile/plugins/ir-data/src/definitions.ts). */
export interface IrDataLike {
  network(): Promise<{ connected: boolean; metered: boolean }>
  freeSpace(): Promise<{ bytes: number }>
  fetchManifest(options: { url: string }): Promise<{ status: number; text: string }>
  readActive(): Promise<{ active: ActiveState | null }>
  stage(request: Parameters<DataInstaller['stage']>[0]): Promise<void>
  promote(options: Parameters<DataInstaller['promote']>[0]): Promise<void>
  writeActive(options: { next: ActiveState }): Promise<void>
  cleanup(options: { keep: { dbNames: string[]; pointsFiles: string[] } }): Promise<{ removed: string[] }>
  cancel(options: { requestId: string }): Promise<void>
  pointsPath(options: { pointsFile: string }): Promise<{ path: string }>
  addListener(eventName: 'stageProgress', listener: (progress: StageProgress) => void): Promise<{ remove(): Promise<void> }>
}

const CODES: readonly InstallErrorCode[] = ['offline', 'timeout', 'http', 'size', 'hash-gzip', 'hash-raw', 'no-space', 'db-invalid', 'points-invalid', 'cancelled', 'io']

/** A rejected plugin call carries the install code in `code` and the detail in `message` (definitions.ts IrDataError). */
export function toInstallError(e: unknown): InstallError {
  if (e instanceof InstallError) return e
  const o = (typeof e === 'object' && e !== null ? e : {}) as { code?: unknown; message?: unknown }
  const detail = typeof o.message === 'string' ? o.message : String(e)
  const code = typeof o.code === 'string' && (CODES as readonly string[]).includes(o.code) ? (o.code as InstallErrorCode) : 'io'
  return new InstallError(code, detail)
}

export interface NativeInstallerDeps {
  plugin: IrDataLike
  /** Capacitor.convertFileSrc: the WebView address of a file path. */
  convertFileSrc(path: string): string
  /** fetch, injectable so a test can answer. */
  fetchFile(url: string): Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>
}

/** DataInstaller over the `ir-data` plugin: the native half does the downloading, hashing and moving; this is the wrapper. */
export function createNativeInstaller(d: NativeInstallerDeps): DataInstaller {
  const p = d.plugin
  return {
    kind: 'native',
    network: () => p.network(),
    async freeSpace() {
      return (await p.freeSpace()).bytes
    },
    async fetchManifest(url) {
      try {
        return await p.fetchManifest({ url })
      } catch (e) {
        throw toInstallError(e)
      }
    },
    async readActive() {
      return (await p.readActive()).active
    },
    async stage(req, onProgress) {
      // progress arrives as events for this request only
      const handle = await p.addListener('stageProgress', (progress) => {
        if (progress.requestId === req.requestId) onProgress(progress)
      })
      try {
        await p.stage(req)
      } catch (e) {
        throw toInstallError(e)
      } finally {
        await handle.remove()
      }
    },
    async promote(v) {
      try {
        await p.promote(v)
      } catch (e) {
        throw toInstallError(e)
      }
    },
    async writeActive(next) {
      await p.writeActive({ next })
    },
    cleanup: (keep) => p.cleanup({ keep }),
    cancel: (requestId) => p.cancel({ requestId }),
    async readPoints(a) {
      // the points file is read by the WebView from its path, so 2 MB never crosses the bridge as JSON
      const { path } = await p.pointsPath({ pointsFile: a.current.pointsFile })
      const r = await d.fetchFile(d.convertFileSrc(path))
      if (!r.ok) throw new InstallError('io', `the points file answered ${r.status}`)
      return r.arrayBuffer()
    },
  }
}

export interface PhoneStorageDeps {
  facade: NativeFacade
  clock: Pick<Clock, 'now'>
}

/** StorageFactory over a SQLite plugin facade. */
export function createNativeStorage(d: PhoneStorageDeps): StorageFactory {
  return {
    kind: 'native',
    userDbPersistent: true,
    async openPlaces(active: ActiveState): Promise<PlacesStore> {
      const db = await openNativeDb(d.facade, active.current.dbName, true)
      try {
        return await openPlacesStore(db, { contentHash: active.current.contentHash, places: active.current.places })
      } catch (e) {
        await db.close().catch(() => undefined)
        throw e
      }
    },
    async openUser(): Promise<UserStore> {
      const db = await openNativeDb(d.facade, USER_DB_NAME, false)
      try {
        return await openUserStore(db, d.clock.now())
      } catch (e) {
        await db.close().catch(() => undefined)
        throw e
      }
    },
  }
}

/**
 * The iPhone's plugins (decision I-22): the SQLite plugin as on Android, and in place of `ir-data` (Android only) the
 * installer of iosInstaller.ts over the Filesystem and Network plugins and the web view's own fetch and sqlite-wasm.
 */
export async function loadIosPlugins(): Promise<{ facade: NativeFacade; installer: DataInstaller }> {
  const [{ CapacitorSQLite, SQLiteConnection }, { Capacitor }, { Filesystem }, { Network }, { loadSqlite3 }] = await Promise.all([
    import('@capacitor-community/sqlite'),
    import('@capacitor/core'),
    import('@capacitor/filesystem'),
    import('@capacitor/network'),
    import('./sqlWasm'),
  ])
  return {
    facade: new SQLiteConnection(CapacitorSQLite) as unknown as NativeFacade,
    installer: createIosInstaller({
      files: filesOverFilesystem(Filesystem as unknown as FilesystemLike, (uri) => Capacitor.convertFileSrc(uri)),
      fetch: (url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<FetchLike>,
      sqlite3: loadSqlite3,
      network: async () => {
        const s = await Network.getStatus()
        return { connected: s.connected, metered: s.connectionType === 'cellular' }
      },
      baseUri: () => document.baseURI,
    }),
  }
}

/** The real plugins: loaded when first asked for. */
export async function loadPhonePlugins(): Promise<{ facade: NativeFacade; installer: DataInstaller }> {
  const [{ CapacitorSQLite, SQLiteConnection }, { Capacitor }, { IrData }] = await Promise.all([import('@capacitor-community/sqlite'), import('@capacitor/core'), import('ir-data')])
  return {
    facade: new SQLiteConnection(CapacitorSQLite) as unknown as NativeFacade,
    installer: createNativeInstaller({
      plugin: IrData as unknown as IrDataLike,
      convertFileSrc: (path) => Capacitor.convertFileSrc(path),
      fetchFile: (url) => fetch(url),
    }),
  }
}
