// The native half of the DataInstaller port (data.md section 11). The app's NativeInstaller wraps this plugin
// and implements DataInstaller from @rocks/core/ports; the shapes below are that port's, made fit for the
// Capacitor bridge (every argument and answer is one object, progress comes as an event, and the points file
// is read by the WebView from its path instead of crossing the bridge).
import type { PluginListenerHandle } from '@capacitor/core'
import type { ActiveState, InstallErrorCode, Manifest, StageProgress, StageRequest } from '@rocks/core/ports'

export type { ActiveState, InstallErrorCode, Manifest, StageProgress, StageRequest }

/** A failed call rejects with an error whose `code` is an InstallErrorCode and whose message is the detail. */
export interface IrDataError {
  code: InstallErrorCode
  message: string
}

export interface IrDataPaths {
  /** <nb>/data: active.json, points/, staging/. */
  dataDir: string
  /** The databases folder, where places_<v'>SQLite.db and meSQLite.db live. */
  databasesDir: string
}

export interface IrDataPlugin {
  /** Returns the plugin's version, so the app can tell the native side is present. */
  ping(): Promise<{ version: string }>

  /** ConnectivityManager: is there a network, and is it metered. */
  network(): Promise<{ connected: boolean; metered: boolean }>

  /** Free bytes in the data folder's filesystem. */
  freeSpace(): Promise<{ bytes: number }>

  /** GET of the manifest text. Never rejects on an HTTP status; rejects with `offline`, `timeout` or `io`. */
  fetchManifest(options: { url: string }): Promise<{ status: number; text: string }>

  /** The parsed <nb>/data/active.json, or null when there is none (or it is not readable JSON). */
  readActive(): Promise<{ active: ActiveState | null }>

  /**
   * Downloads (or reads from the APK assets) the database and points files of the manifest into staging,
   * verifying sizes, both SHA-256 values and the content (data.md 11.5). Emits `stageProgress` events, at
   * most 5 a second. Rejects with an IrDataError.
   */
  stage(request: StageRequest): Promise<void>

  /** Renames the staged files to their live names. Refuses the active database name unless `force`. */
  promote(options: { manifest: Manifest; force?: boolean }): Promise<void>

  /** Writes active.json by temporary file and rename. The app composes the content. */
  writeActive(options: { next: ActiveState }): Promise<void>

  /** Deletes old places databases, points files and staging files not kept. Never touches meSQLite.db. */
  cleanup(options: { keep: { dbNames: string[]; pointsFiles: string[] } }): Promise<{ removed: string[] }>

  /** Stops a running stage; it then rejects with `cancelled` and keeps resumable partial files. */
  cancel(options: { requestId: string }): Promise<void>

  /**
   * The absolute path of a live points file (pointsFile as in active.json, relative to <nb>/data). The app
   * reads it whole with fetch(Capacitor.convertFileSrc(path)), which DataInstaller.readPoints returns.
   */
  pointsPath(options: { pointsFile: string }): Promise<{ path: string }>

  /** The folders, for the developer corner and the emulator tests. */
  paths(): Promise<IrDataPaths>

  addListener(eventName: 'stageProgress', listener: (progress: StageProgress) => void): Promise<PluginListenerHandle>
  removeAllListeners(): Promise<void>
}
