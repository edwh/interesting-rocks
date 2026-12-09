// manifest.json: parsing, validation and the compatibility rules (data.md section 3, D-DATA-11 and D-DATA-12), and
// the active.json version record made from a manifest (section 11.2). Pure: no network, no clock.
import { FOLD_VERSION } from '../text/fold'
import type { ActiveVersion, Manifest } from '../ports/installer'
import { compareAppVersion, isNewer } from './version'
import type { DataStamp } from './version'

export const MANIFEST_FORMATS: readonly number[] = [1]
export const SUPPORTED_SCHEMAS: readonly number[] = [1]
export const POINTS_FORMATS: readonly number[] = [1]
/** The fold version this app was built with (the manifest's `foldVersion` must equal it). */
export const FOLD_VERSION_SUPPORTED: number = FOLD_VERSION

export type ManifestParse =
  | { ok: true; manifest: Manifest }
  | { ok: false; reason: 'bad-json' | 'invalid'; detail: string }

const HEX64 = /^[0-9a-f]{64}$/
/** A data file name: no folder, no way out of the data folder. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
const APP_VERSION = /^\d+(\.\d+){0,2}$/

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
}

function fileProblem(name: string, f: unknown, extra: string): string | null {
  if (!isObject(f)) return `${name} is missing`
  if (typeof f.file !== 'string' || !FILE_NAME.test(f.file) || f.file.includes('..')) return `${name}.file is not a plain file name`
  for (const k of ['bytes', 'gzipBytes', extra]) if (!isCount(f[k])) return `${name}.${k} is not a count`
  for (const k of ['sha256', 'gzipSha256']) if (typeof f[k] !== 'string' || !HEX64.test(f[k] as string)) return `${name}.${k} is not 64 hex digits`
  return null
}

/** Checks the shape the app relies on. It does not judge compatibility (that is evaluateManifest). */
export function validateManifest(v: unknown): string | null {
  if (!isObject(v)) return 'the manifest is not an object'
  for (const k of ['format', 'schemaVersion', 'pointsFormat', 'foldVersion', 'revision']) if (!isCount(v[k])) return `${k} is not a count`
  for (const k of ['dataVersion', 'dataDate', 'photoBase']) if (typeof v[k] !== 'string') return `${k} is not text`
  if (typeof v.minAppVersion !== 'string' || !APP_VERSION.test(v.minAppVersion)) return 'minAppVersion is not dotted integers'
  if (typeof v.dataDate === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(v.dataDate)) return 'dataDate is not YYYY-MM-DD'
  if (typeof v.contentHash !== 'string' || !HEX64.test(v.contentHash)) return 'contentHash is not 64 hex digits'
  const db = fileProblem('db', v.db, 'pageSize')
  if (db) return db
  const pts = fileProblem('points', v.points, 'records')
  if (pts) return pts
  if (!isObject(v.counts)) return 'counts is missing'
  for (const k of ['layers', 'places', 'placesWithPhotos', 'photoRows', 'tier1', 'aliases']) if (!isCount(v.counts[k])) return `counts.${k} is not a count`
  if (!Array.isArray(v.layers)) return 'layers is not a list'
  if (!Array.isArray(v.dataLicences)) return 'dataLicences is not a list'
  return null
}

/** Reads manifest.json text. */
export function parseManifest(text: string): ManifestParse {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch (e) {
    return { ok: false, reason: 'bad-json', detail: e instanceof Error ? e.message : String(e) }
  }
  const problem = validateManifest(v)
  if (problem !== null) return { ok: false, reason: 'invalid', detail: problem }
  return { ok: true, manifest: v as Manifest }
}

/** Why a manifest cannot be installed by this app (rules 1 to 3). */
export type IncompatibleReason = 'manifest-format' | 'schema' | 'app-too-old'

export type ManifestVerdict =
  | { kind: 'incompatible'; reason: IncompatibleReason }
  | { kind: 'not-newer' }
  | { kind: 'available' }

/** Only the version fields of a manifest or active version, so installed data and a bundled manifest can both be asked. */
export type VersionFields = Pick<Manifest, 'format' | 'schemaVersion' | 'pointsFormat' | 'foldVersion' | 'minAppVersion'>

/** Rules 1 to 3. Null when the app can install this data. */
export function checkCompat(m: VersionFields, appVersion: string): IncompatibleReason | null {
  if (!MANIFEST_FORMATS.includes(m.format)) return 'manifest-format'
  if (!SUPPORTED_SCHEMAS.includes(m.schemaVersion) || !POINTS_FORMATS.includes(m.pointsFormat) || m.foldVersion !== FOLD_VERSION_SUPPORTED) return 'schema'
  if (compareAppVersion(m.minAppVersion, appVersion) > 0) return 'app-too-old'
  return null
}

/** Rules 1 to 5 in order; the first that fails decides. */
export function evaluateManifest(m: Manifest, ctx: { appVersion: string; installed: DataStamp | null }): ManifestVerdict {
  const reason = checkCompat(m, ctx.appVersion)
  if (reason !== null) return { kind: 'incompatible', reason }
  if (!isNewer(m, ctx.installed)) return { kind: 'not-newer' }
  return { kind: 'available' }
}

/** Whether installed data (active.json `current`) is one this app can still read: the first start rule of 11.3. */
export function isSupportedVersion(v: Pick<ActiveVersion, 'schemaVersion' | 'pointsFormat' | 'foldVersion'>): boolean {
  return SUPPORTED_SCHEMAS.includes(v.schemaVersion) && POINTS_FORMATS.includes(v.pointsFormat) && v.foldVersion === FOLD_VERSION_SUPPORTED
}

/** `places_<v'>`: every character of the data version outside [0-9a-z] becomes an underscore (data.md 11.2). */
export function dbNameFor(dataVersion: string): string {
  return 'places_' + dataVersion.replace(/[^0-9a-z]/g, '_')
}

/** `points/places-<v>.pts`, relative to `<nb>/data/`. */
export function pointsFileFor(dataVersion: string): string {
  return `points/places-${dataVersion}.pts`
}

/** The `current` (or `previous`) record of active.json for a manifest just installed. */
export function activeVersionFor(m: Manifest, source: 'asset' | 'network', installedAt: number): ActiveVersion {
  return {
    dataVersion: m.dataVersion,
    dataDate: m.dataDate,
    revision: m.revision,
    contentHash: m.contentHash,
    schemaVersion: m.schemaVersion,
    pointsFormat: m.pointsFormat,
    foldVersion: m.foldVersion,
    dbName: dbNameFor(m.dataVersion),
    pointsFile: pointsFileFor(m.dataVersion),
    photoBase: m.photoBase,
    places: m.counts.places,
    installedAt,
    source,
  }
}
