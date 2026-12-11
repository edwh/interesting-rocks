// What every capture adapter does with the bytes it got (photos.md section 4): check the first bytes; a plain JPEG
// (jpeg.ts plainJpeg: baseline, one or three components, no multi-picture index) already within 2048 px and upright is
// kept as it is with its metadata segments taken out, ending at its end-of-image marker; anything else (another format, a
// JPEG that is not plain, larger than asked, or turned by its EXIF Orientation) is drawn once through a canvas, which
// writes a fresh plain JPEG with no metadata; if that fails, bad_format. Shorter than 400 px on its long side: too_small. A chosen photo's position comes
// from the plugin's metadata when it gave one, else from the file's own EXIF, read before anything is taken out.

import type { CaptureResult, CaptureSource } from '../ports/capture'
import type { PhotoData } from '../ports/upload'
import { isJpeg, plainJpeg, readJpeg, type FilePos } from './jpeg'
import { PHOTO_MAX_BYTES } from './record'

/** The long side a photo is made to at most (photos.md section 4). */
export const PHOTO_MAX_SIDE = 2048
/** A photo shorter than this on its long side cannot show the place (photo.too_small). */
export const PHOTO_MIN_SIDE = 400
/** The JPEG quality of a photo drawn through the canvas (0.85, as the plugin's quality 85). */
export const PHOTO_JPEG_QUALITY = 0.85

export interface Redrawn {
  data: PhotoData
  width: number
  height: number
}

/**
 * Draws the picture once at most `maxSide` px on its long side and encodes it as a JPEG; null when it cannot be decoded.
 * `turn`: apply the file's EXIF Orientation (the browser's createImageBitmap `imageOrientation: 'from-image'`); false
 * when the pixels are already upright (the camera plugin's correctOrientation) and a tag left in the file must be ignored.
 */
export type RedrawFn = (data: PhotoData, o: { maxSide: number; quality: number; turn: boolean }) => Promise<Redrawn | null>

export interface PrepareOptions {
  source: CaptureSource
  redraw: RedrawFn
  /** The pixels are already upright whatever the file's Orientation tag says (the camera plugin with correctOrientation). */
  upright?: boolean
  /** A chosen photo's position as the camera plugin's metadata gave it, if it did. */
  pluginPos?: FilePos | null
  /** Makes a PhotoData of bytes (a Blob in the WebView). */
  toData: (bytes: Uint8Array) => PhotoData
}

/** The photo to keep, or why there is none. Never rejects. */
export async function preparePhoto(input: PhotoData, o: PrepareOptions): Promise<CaptureResult> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await input.arrayBuffer())
  } catch {
    return { ok: false, problem: 'read_failed' }
  }
  if (bytes.length === 0) return { ok: false, problem: 'read_failed' }
  const info = readJpeg(bytes)
  const filePos = o.source === 'library' ? (o.pluginPos ?? info?.gps ?? null) : null
  const turned = info !== null && info.orientation !== 1 && o.upright !== true
  const kept = info !== null && !turned && Math.max(info.width, info.height) <= PHOTO_MAX_SIDE ? plainJpeg(bytes) : null
  if (info !== null && kept !== null) {
    if (Math.max(info.width, info.height) < PHOTO_MIN_SIDE) return { ok: false, problem: 'too_small' }
    if (kept.length > PHOTO_MAX_BYTES) return { ok: false, problem: 'bad_format' }
    return { ok: true, photo: { data: kept === bytes ? input : o.toData(kept), width: info.width, height: info.height, filePos } }
  }
  let r: Redrawn | null
  try {
    r = await o.redraw(input, { maxSide: PHOTO_MAX_SIDE, quality: PHOTO_JPEG_QUALITY, turn: o.upright !== true })
  } catch {
    r = null
  }
  if (r === null || r.width <= 0 || r.height <= 0) return { ok: false, problem: 'bad_format' }
  const out = new Uint8Array(await r.data.arrayBuffer())
  if (!isJpeg(out) || out.length > PHOTO_MAX_BYTES) return { ok: false, problem: 'bad_format' }
  if (Math.max(r.width, r.height) < PHOTO_MIN_SIDE) return { ok: false, problem: 'too_small' }
  return { ok: true, photo: { data: r.data, width: r.width, height: r.height, filePos } }
}
