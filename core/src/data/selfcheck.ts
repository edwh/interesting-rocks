// The self-check of data.md 11.6, as rules over what the adapters read (cheap: every cold start and after every
// switch). The adapters read the meta table and the points file; these functions say what is wrong, or null.
import type { ActiveVersion } from '../ports/installer'
import { PointsFile } from '../points'

/** The starred keys of data.md 1.7: the values this app was built with. */
export const EXPECTED_META: Readonly<Record<string, string>> = {
  schema_version: '1',
  points_format: '1',
  fold_version: '1',
  grid_origin_lat5: '4900000',
  grid_origin_lon5: '-1100000',
  grid_lat_e5: '1000',
  grid_lon_e5: '2000',
  grid_stride: '2048',
  access_values: 'open,limited,unknown,gone',
}

export function hexOf(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += b.toString(16).padStart(2, '0')
  return s
}

/** The meta table against the app's constants and the active record. Null means it passes. */
export function checkMeta(meta: Readonly<Record<string, string>>, current: Pick<ActiveVersion, 'contentHash' | 'places'>): string | null {
  for (const [k, want] of Object.entries(EXPECTED_META)) {
    if (meta[k] !== want) return `meta ${k} is ${meta[k] === undefined ? 'missing' : `"${meta[k]}"`}, the app needs "${want}"`
  }
  if (meta.content_hash !== current.contentHash) return 'meta content_hash differs from the installed version'
  if (meta.place_count !== String(current.places)) return `meta place_count is ${meta.place_count ?? 'missing'}, the installed version has ${current.places}`
  return null
}

/** The points file: its header validates, its content hash starts with the active one, its record count is the place count. */
export function checkPointsAgainst(bytes: ArrayBuffer | Uint8Array, current: Pick<ActiveVersion, 'contentHash' | 'places'>): string | null {
  let file: PointsFile
  try {
    file = PointsFile.parse(bytes)
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
  if (hexOf(file.header.contentHash16) !== current.contentHash.slice(0, 32)) return 'points file content hash differs from the installed version'
  if (file.recordCount !== current.places) return `points file has ${file.recordCount} records, the installed version has ${current.places} places`
  return null
}
