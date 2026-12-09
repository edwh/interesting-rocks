// The installer port, exactly as data.md section 11.1 writes it, with the manifest and active.json shapes of
// data.md section 3 and 11.2.

export interface ManifestFile {
  file: string
  bytes: number
  sha256: string
  gzipBytes: number
  gzipSha256: string
}

export interface ManifestLayer {
  idx: number
  key: string
  name: string
  family: string
  color: string
  count: number
  tier1: number
  fetched: string | null
  defaultOn: boolean
  licence: string
  attribution: string
}

/** manifest.json (data.md section 3). */
export interface Manifest {
  format: number
  schemaVersion: number
  pointsFormat: number
  foldVersion: number
  minAppVersion: string
  dataVersion: string
  dataDate: string
  revision: number
  contentHash: string
  builtWith: { node: string; script: number; sqlite: string }
  photoBase: string
  db: ManifestFile & { pageSize: number }
  points: ManifestFile & { records: number }
  counts: {
    layers: number
    places: number
    placesWithPhotos: number
    photoRows: number
    tier1: number
    aliases: number
  }
  layers: ManifestLayer[]
  dataLicences: { name: string; url: string }[]
  repairs: Record<string, number>
  warnings: Record<string, number>
}

/** One installed data version, as written in active.json (data.md 11.2). */
export interface ActiveVersion {
  dataVersion: string
  dataDate: string
  revision: number
  contentHash: string
  schemaVersion: number
  pointsFormat: number
  foldVersion: number
  dbName: string
  pointsFile: string
  photoBase: string
  places: number
  installedAt: number
  source: 'asset' | 'network'
}

/** The content of active.json. */
export interface ActiveState {
  format: 1
  current: ActiveVersion
  previous: ActiveVersion | null
  healthyStarts: number
}

export interface StageRequest {
  requestId: string
  manifest: Manifest
  /** dir: 'public/data/snapshot' */
  source: { kind: 'network'; baseUrl: string } | { kind: 'asset'; dir: string }
}
export interface StageProgress {
  requestId: string
  phase: 'download' | 'verify' | 'unpack' | 'check'
  file: 'db' | 'points'
  done: number
  total: number
}
/** What promote needs: the staged files are the ones of this manifest. force repairs a corrupt active file only. */
export interface PromoteRequest {
  manifest: Manifest
  force?: boolean
}

export type InstallErrorCode =
  | 'offline'
  | 'timeout'
  | 'http'
  | 'size'
  | 'hash-gzip'
  | 'hash-raw'
  | 'no-space'
  | 'db-invalid'
  | 'points-invalid'
  | 'cancelled'
  | 'io'

export class InstallError extends Error {
  readonly code: InstallErrorCode
  readonly detail: string
  constructor(code: InstallErrorCode, detail: string) {
    super(`${code}: ${detail}`)
    this.name = 'InstallError'
    this.code = code
    this.detail = detail
  }
}

export interface DataInstaller {
  readonly kind: 'native' | 'web'
  network(): Promise<{ connected: boolean; metered: boolean }>
  /** Bytes; web: Infinity. */
  freeSpace(): Promise<number>
  /** Never throws on an HTTP status. */
  fetchManifest(url: string): Promise<{ status: number; text: string }>
  readActive(): Promise<ActiveState | null>
  /** Throws InstallError. */
  stage(req: StageRequest, onProgress: (p: StageProgress) => void): Promise<void>
  /** Staged files to their live names; not yet active. */
  promote(v: PromoteRequest): Promise<void>
  /** Atomic pointer swap. */
  writeActive(next: ActiveState): Promise<void>
  cleanup(keep: { dbNames: string[]; pointsFiles: string[] }): Promise<{ removed: string[] }>
  cancel(requestId: string): Promise<void>
  /** The whole points file. */
  readPoints(a: ActiveState): Promise<ArrayBuffer>
}
