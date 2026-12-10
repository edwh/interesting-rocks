// Where a photo was taken (photos.md section 2 step 5 and section 5). A photo taken in the app carries the phone's fix by
// the rule of a report's fix (api.md 8.0.4: no older than 120 s, 100 m or better, not a mock, position permission
// granted), taken when the camera returns. A chosen photo carries only the position written in its own file, and never
// the phone's fix, because it may have been taken anywhere. The person's switch sends none. Nothing here logs a position.

import type { TextKey, TextParams } from '../text/text'
import { usableFix, type PresenceContext, type PresenceFix } from '../reports/presence'
import { round5 } from '../reports/text'
import { PHOTO_POS_MAX_ACCURACY_M, type PhotoPos, type PhotoSource } from './record'

export interface PhotoPositionInput {
  source: PhotoSource
  /** The person's choice for this photo (the default follows the report's "Send my phone's position" box). */
  send: boolean
  /** The latest fix when the camera returned, or null. Used for a camera photo only. */
  fix: PresenceFix | null
  permission: PresenceContext['permission']
  /** The moment the camera returned. */
  nowMs: number
  /** The position in a chosen photo's own file (its EXIF GPS block), when the plugin handed one over. */
  file: { lat: number; lon: number; accuracyM?: number } | null
}

/** Whole metres, rounded up so the accuracy is never claimed better than it was. */
const wholeMetres = (m: number): number => Math.max(0, Math.ceil(m - 1e-9))

/**
 * The position the record carries, or null. Decisions where section 5 is silent: a file's accuracy worse than 100 m drops
 * the position (as the report rule would); a file position of exactly 0, 0 is an empty GPS block, not a place.
 */
export function photoPosition(i: PhotoPositionInput): PhotoPos | null {
  if (!i.send) return null
  if (i.source === 'camera') {
    const use = usableFix(i.fix, { nowMs: i.nowMs, dayIsToday: true, permission: i.permission })
    if (use === null) return null
    return { lat: round5(use.lat), lon: round5(use.lon), accuracyM: wholeMetres(use.accuracyM), from: 'phone' }
  }
  const f = i.file
  if (f === null || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) return null
  const lat = round5(f.lat)
  const lon = round5(f.lon)
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180 || (lat === 0 && lon === 0)) return null
  if (f.accuracyM === undefined || !Number.isFinite(f.accuracyM) || f.accuracyM < 0) return { lat, lon, from: 'file' }
  if (f.accuracyM > PHOTO_POS_MAX_ACCURACY_M) return null
  return { lat, lon, accuracyM: wholeMetres(f.accuracyM), from: 'file' }
}

/** The one line under a photo's thumbnail in Log a visit: which position goes with it, or that none does. */
export function positionLine(pos: PhotoPos | null, o: { send: boolean }): { key: TextKey; params: TextParams } {
  if (!o.send) return { key: 'photo.pos.off', params: {} }
  if (pos === null) return { key: 'photo.pos.none', params: {} }
  if (pos.from === 'phone') return { key: 'photo.pos.camera', params: { n: pos.accuracyM ?? 0 } }
  return { key: 'photo.pos.file', params: {} }
}
