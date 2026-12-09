// The places as the plugin needs to find them (alerts.md `setDataFiles`, D-ALERT-18): two absolute paths inside the app's
// own folders, the data version and the content hash that must equal the value in both files. The paths come from the
// `ir-data` plugin, which installed the files. In a browser there are no paths: the page's own data layer is the source
// (alerts.md 2.3), so the answer carries the version and the hash only.
import type { ActiveState, AlertDataFiles, DataInstaller } from '@rocks/core/ports'

/** What is used of the `ir-data` plugin (its definitions.ts). */
export interface PathsSource {
  paths(): Promise<{ dataDir: string; databasesDir: string }>
  pointsPath(o: { pointsFile: string }): Promise<{ path: string }>
}

export interface DataFilesDeps {
  installer: Pick<DataInstaller, 'readActive'>
  native: boolean
  /** The `ir-data` plugin; loaded only on a phone. */
  pathsSource?: () => Promise<PathsSource>
}

/** The plugin loaded on first use, so the browser build never pulls it in. */
export async function loadPathsSource(): Promise<PathsSource> {
  const { IrData } = await import('ir-data')
  return { paths: () => IrData.paths(), pointsPath: (o) => IrData.pointsPath(o) }
}

/** The files of the active places, or null when none are installed. Throws only when the paths cannot be read. */
export async function resolveDataFiles(d: DataFilesDeps): Promise<AlertDataFiles | null> {
  const active: ActiveState | null = await d.installer.readActive()
  if (active === null) return null
  const v = active.current
  if (!d.native) return { pointsPath: '', placesDbPath: '', dataVersion: v.dataVersion, contentHash: v.contentHash }
  const source = await (d.pathsSource ?? loadPathsSource)()
  const [{ databasesDir }, { path }] = await Promise.all([source.paths(), source.pointsPath({ pointsFile: v.pointsFile })])
  // The SQLite plugin appends `SQLite.db` to the connection name (data.md 6.1).
  return { pointsPath: path, placesDbPath: `${databasesDir.replace(/\/$/, '')}/${v.dbName}SQLite.db`, dataVersion: v.dataVersion, contentHash: v.contentHash }
}
