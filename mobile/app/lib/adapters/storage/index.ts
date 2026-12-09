// createStorage: the one place the storage implementation is chosen (data.md 8.4): the SQLite plugin and the ir-data
// plugin on the phone, sqlite-wasm and IndexedDB in the browser. The three results are the storage services of
// core's `Services`; the phone's plugins are loaded the first time one is used.
import type { ActiveState, Clock, DataInstaller, PlacesStore, PointsStore, StorageFactory, UserStore } from '@rocks/core/ports'
import { createBrowserStorage } from './browser'
import type { NativeFacade } from './nativeDb'
import type { BrowserStorage } from './browser'
import { isIosPlatform } from '../env'
import { createNativeStorage, loadIosPlugins, loadPhonePlugins } from './phone'
import type { LocksLike } from './webUser'

export interface StorageEnv {
  /** Capacitor.isNativePlatform(): see adapters/env.ts. */
  native: boolean
  /** On a phone, an iPhone: the installer of iosInstaller.ts in place of `ir-data` (I-22). Omitted: read from the shell. */
  ios?: boolean
  /** Which plugins a phone uses; given by tests. Omitted: the real ones for the platform. */
  plugins?: () => Promise<{ facade: NativeFacade; installer: DataInstaller }>
  /** Only `now` is used (the migration records and the staging times). Omitted: the system clock. */
  clock?: Pick<Clock, 'now'>
}

export interface StorageParts {
  storage: StorageFactory & { flushDb(): Promise<void> }
  installer: DataInstaller
  points: PointsStore
  /** The browser build's own storage (for the data service to read `userDbProblem`), else null. */
  browser: BrowserStorage | null
}

export function createStorage(env: StorageEnv): StorageParts {
  const clock = env.clock ?? { now: () => Date.now() }
  if (!env.native) {
    const b = createBrowserStorage({
      clock,
      idb: typeof indexedDB === 'undefined' ? null : (indexedDB as never),
      locks: typeof navigator === 'undefined' ? null : ((navigator as unknown as { locks?: LocksLike }).locks ?? null),
      onPageHide: (fn) => globalThis.addEventListener?.('pagehide', fn),
    })
    return { storage: b, installer: b.installer, points: b.points, browser: b }
  }

  const plugins = (env.plugins ?? ((env.ios ?? isIosPlatform()) ? loadIosPlugins : loadPhonePlugins))()
  const storage: StorageParts['storage'] = {
    kind: 'native',
    userDbPersistent: true,
    openPlaces: async (active: ActiveState): Promise<PlacesStore> => createNativeStorage({ facade: (await plugins).facade, clock }).openPlaces(active),
    openUser: async (): Promise<UserStore> => createNativeStorage({ facade: (await plugins).facade, clock }).openUser(),
    async flushDb() {},
  }
  const installer: DataInstaller = {
    kind: 'native',
    network: async () => (await plugins).installer.network(),
    freeSpace: async () => (await plugins).installer.freeSpace(),
    fetchManifest: async (url) => (await plugins).installer.fetchManifest(url),
    readActive: async () => (await plugins).installer.readActive(),
    stage: async (req, onProgress) => (await plugins).installer.stage(req, onProgress),
    promote: async (v) => (await plugins).installer.promote(v),
    writeActive: async (next) => (await plugins).installer.writeActive(next),
    cleanup: async (keep) => (await plugins).installer.cleanup(keep),
    cancel: async (id) => (await plugins).installer.cancel(id),
    readPoints: async (a) => (await plugins).installer.readPoints(a),
  }
  const points: PointsStore = {
    async load() {
      const a = await installer.readActive()
      if (a === null) throw new Error('there is no installed data to read the points from')
      return installer.readPoints(a)
    },
  }
  return { storage, installer, points, browser: null }
}
