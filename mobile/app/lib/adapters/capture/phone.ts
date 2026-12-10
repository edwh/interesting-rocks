// The phone's camera and photo picker through @capacitor/camera 8.2 (photos.md sections 2 and 4): takePhoto, made small
// by the plugin itself (targetWidth and targetHeight 2048, quality 85, correctOrientation), never saved to the gallery.
// Choosing differs by platform. On the iPhone, chooseFromGallery; what it hands back is checked by its first bytes like
// everything else (core preparePhoto), and the WebView's canvas draws what is not a small JPEG (Safari decodes HEIC).
// On Android, chooseFromGallery of 8.2.8 was found on the emulator (EM-PHOTO-02 and 03, 10 December 2026) to ignore the
// target size and hand back the picked file as it is: a HEIC stayed a HEIC, which Android's WebView cannot decode, so every
// iPhone-made photo on an Android phone was refused. Android therefore chooses through the deprecated getPhoto with source
// PHOTOS: the same system photo picker (single choice, no permission), decoded natively (HEIC included), turned upright,
// made at most 2048 px and written as a JPEG by the plugin. When the plugin drops getPhoto (its next major version), this
// must be done again. On Android the system camera and the system photo picker do the work, so the app holds and asks no
// permission; on an iPhone the system asks once for the camera, with the purpose string of section 13.
// The plugin's errors carry codes: 0003 camera refused (now or before), 0005 library refused, 0006 cancelled, 0007 no camera,
// 0008 bad image data, 0010 failed, 0011 not found.
import type { CapturePort, CaptureResult, CaptureSource, PhotoData } from '@rocks/core/ports'
import { gpsFromPluginExif, preparePhoto, readJpeg, PHOTO_MAX_SIDE, type RedrawFn } from '@rocks/core/photos'
import { isIosPlatform } from '../env'
import { canvasRedraw, jpegBlob } from './redraw'

/** The part of a MediaResult this adapter reads. */
export interface PluginMedia {
  webPath?: string
  uri?: string
  metadata?: { format?: string; exif?: unknown }
}
/** The part of the deprecated getPhoto's answer (a Photo) this adapter reads. */
export interface LegacyPhoto {
  webPath?: string
  format?: string
  exif?: unknown
}
export interface CameraLike {
  takePhoto(o: Record<string, unknown>): Promise<PluginMedia>
  chooseFromGallery(o: Record<string, unknown>): Promise<{ results: PluginMedia[] }>
  getPhoto(o: Record<string, unknown>): Promise<LegacyPhoto>
}

// The plugin's enums, written out so no enum import is needed (EncodingType.JPEG, MediaTypeSelection.Photo,
// CameraSource.Photos, CameraResultType.Uri).
const JPEG = 0
const PHOTO = 0
const SMALL = { quality: 85, targetWidth: PHOTO_MAX_SIDE, targetHeight: PHOTO_MAX_SIDE, correctOrientation: true, editable: 'no' }
export const TAKE_OPTIONS = { ...SMALL, encodingType: JPEG, saveToGallery: false, includeMetadata: false }
export const CHOOSE_OPTIONS = { ...SMALL, mediaType: PHOTO, allowMultipleSelection: false, includeMetadata: true }
/** Android's choice (see the head of this file): the photo picker through getPhoto, made a small upright JPEG natively. */
export const PICK_OPTIONS_ANDROID = {
  source: 'PHOTOS',
  resultType: 'uri',
  quality: 85,
  width: PHOTO_MAX_SIDE,
  height: PHOTO_MAX_SIDE,
  correctOrientation: true,
  saveToGallery: false,
  allowEditing: false,
}

/** The problem a plugin error means. Anything unknown is a failure to read, never a silent cancel. */
export function problemOf(e: unknown): Exclude<CaptureResult, { ok: true }> {
  const code = typeof (e as { code?: unknown } | null)?.code === 'string' ? (e as { code: string }).code : ''
  const message = e instanceof Error ? e.message : String(e ?? '')
  if (code.endsWith('CAMR-0003')) return { ok: false, problem: 'camera_denied' }
  if (code.endsWith('CAMR-0006') || code.endsWith('CAMR-0013') || /cancel/i.test(message)) return { ok: false, problem: 'cancelled' }
  if (code.endsWith('CAMR-0007')) return { ok: false, problem: 'camera_none' }
  if (code.endsWith('CAMR-0008')) return { ok: false, problem: 'bad_format' }
  return { ok: false, problem: 'read_failed' }
}

// {p}, not the plugin itself: a plugin proxy must never be the value of a promise (architecture.md R10).
async function loadCamera(): Promise<{ p: CameraLike }> {
  const m = await import('@capacitor/camera')
  return { p: m.Camera as unknown as CameraLike }
}

/** The picture's bytes: the WebView reads the plugin's file through its web path. */
async function fetchMedia(m: PluginMedia): Promise<PhotoData> {
  if (!m.webPath) throw new Error('the plugin gave no web path')
  const res = await fetch(m.webPath)
  if (!res.ok) throw new Error(`the picture could not be read (${res.status})`)
  return res.blob()
}

/**
 * What the plugin handed back, as the debug build reports it (the beacon `photo-media`, read by the emulator scenarios
 * EM-PHOTO-01 to 03): the shape of its answer and of the file, never a value that could place anyone. The web path keeps
 * its scheme, host and first path segment only; metadata.exif is described by its type and its tag names; of the file's own
 * EXIF only the Orientation and whether a GPS block is there.
 */
export interface MediaShape {
  [k: string]: string | number | boolean
  source: CaptureSource
  /** Scheme, host and first path segment, then the extension; '' when absent. */
  webPath: string
  uri: string
  /** The keys of `metadata`, comma-separated. */
  metaKeys: string
  format: string
  /** typeof metadata.exif as it arrived: 'string', 'object', 'absent', 'null', 'array'. */
  exifType: string
  /** Its tag names other than GPS ones, comma-separated, and how many GPS tags it had. */
  exifTags: string
  exifGpsTags: number
  /** The kinds of the GPS tags' values, counted (gpsValueKinds): never a value. */
  exifGpsValues: string
  /** The names of the GPS tags of the "value" kind (names only). */
  exifGpsValued: string
  exifOrientation: string
  bytes: number
  /** The file's first four bytes in hex. */
  head: string
  /**
   * From the file itself (0 when it is no JPEG): size, EXIF Orientation, whether it holds a GPS position, and whether it
   * holds a GPS block whose position is 0, 0 (what Android's redaction leaves, which the app reads as none).
   */
  jpegWidth: number
  jpegHeight: number
  jpegOrientation: number
  jpegGps: boolean
  jpegGpsZero: boolean
}

const pathHead = (p: string | undefined): string => {
  if (typeof p !== 'string' || p === '') return ''
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/]*)(\/[^/]*)?/i.exec(p)
  if (m === null) return `(${p.length} characters, no scheme)`
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(p)?.[1]
  return `${m[1]}${m[2] ?? ''}/…${ext ? '.' + ext : ''}`
}

/**
 * What kind of value each GPS tag holds, counted, never the value: "empty" (null, undefined, ''), "zero" (every number in
 * it 0, as Android's redaction leaves it), "value" (anything else). E.g. "empty 0, zero 4, value 1".
 */
function gpsValueKinds(exif: unknown, keys: string[]): string {
  const n = { empty: 0, zero: 0, value: 0 }
  for (const k of keys) {
    const v = (exif as Record<string, unknown>)[k]
    if (v === null || v === undefined || v === '') n.empty++
    else if (String(v).split(',').every((p) => /^\s*[+-]?0+(\.0*)?(\/\d+)?\s*$/.test(p))) n.zero++
    else n.value++
  }
  return `empty ${n.empty}, zero ${n.zero}, value ${n.value}`
}

/** The shape of a plugin answer and of the bytes read from it (see MediaShape). */
export function mediaShape(source: CaptureSource, m: PluginMedia, bytes: Uint8Array): MediaShape {
  const meta = m.metadata
  let exif: unknown = meta?.exif
  const exifType = exif === undefined ? 'absent' : exif === null ? 'null' : Array.isArray(exif) ? 'array' : typeof exif
  if (typeof exif === 'string') {
    try {
      exif = JSON.parse(exif)
    } catch {
      exif = null
    }
  }
  const tags = exif !== null && typeof exif === 'object' && !Array.isArray(exif) ? Object.keys(exif as object).sort() : []
  const orientation = tags.includes('Orientation') ? String((exif as Record<string, unknown>).Orientation) : ''
  const info = readJpeg(bytes)
  const gpsTag = (k: string): boolean => /^GPS/.test(k) || k === '{GPS}'
  return {
    source,
    webPath: pathHead(m.webPath),
    uri: pathHead(m.uri),
    metaKeys: meta && typeof meta === 'object' ? Object.keys(meta).sort().join(',') : '',
    format: typeof meta?.format === 'string' ? meta.format : '',
    exifType,
    // GPS tags are counted, not named one by one, and never their values.
    exifTags: tags.filter((k) => !gpsTag(k)).join(','),
    exifGpsTags: tags.filter(gpsTag).length,
    exifGpsValues: gpsValueKinds(exif, tags.filter(gpsTag)),
    exifGpsValued: tags.filter((k) => gpsTag(k) && gpsValueKinds(exif, [k]).endsWith('value 1')).join(','),
    exifOrientation: orientation,
    bytes: bytes.length,
    head: Array.from(bytes.subarray(0, 4), (b) => b.toString(16).padStart(2, '0')).join(' '),
    jpegWidth: info?.width ?? 0,
    jpegHeight: info?.height ?? 0,
    jpegOrientation: info?.orientation ?? 0,
    jpegGps: info?.gps != null && !(info.gps.lat === 0 && info.gps.lon === 0),
    jpegGpsZero: info?.gps != null && info.gps.lat === 0 && info.gps.lon === 0,
  }
}

export interface PhoneCaptureDeps {
  load?: () => Promise<{ p: CameraLike }>
  read?: (m: PluginMedia) => Promise<PhotoData>
  redraw?: RedrawFn
  /** Debug builds only: told the shape of each plugin answer (services.ts sends it as the beacon photo-media). */
  inspect?: (shape: MediaShape) => void
  /** On an iPhone (default: read from the shell). Android chooses through getPhoto (see the head of this file). */
  ios?: boolean
}

/** A getPhoto answer in the shape of a MediaResult. */
const fromLegacy = (r: LegacyPhoto): PluginMedia => ({ webPath: r.webPath, metadata: { format: r.format, exif: r.exif } })

async function choose(p: CameraLike, ios: boolean): Promise<PluginMedia | undefined> {
  if (!ios) return fromLegacy(await p.getPhoto(PICK_OPTIONS_ANDROID))
  return (await p.chooseFromGallery(CHOOSE_OPTIONS)).results[0]
}

export function createPhoneCapture(deps: PhoneCaptureDeps = {}): CapturePort {
  const load = deps.load ?? loadCamera
  const read = deps.read ?? fetchMedia
  const redraw = deps.redraw ?? canvasRedraw
  const ios = deps.ios ?? isIosPlatform()
  return {
    async capture(source: CaptureSource): Promise<CaptureResult> {
      let media: PluginMedia | undefined
      try {
        const { p } = await load()
        media = source === 'camera' ? await p.takePhoto(TAKE_OPTIONS) : await choose(p, ios)
      } catch (e) {
        return problemOf(e)
      }
      if (media === undefined) return { ok: false, problem: 'cancelled' }
      let data: PhotoData
      try {
        data = await read(media)
      } catch {
        return { ok: false, problem: 'read_failed' }
      }
      if (deps.inspect) {
        try {
          deps.inspect(mediaShape(source, media, new Uint8Array(await data.arrayBuffer())))
        } catch {
          // a report for the test harness is never worth a photo
        }
      }
      return preparePhoto(data, {
        source,
        redraw,
        upright: true,
        pluginPos: source === 'library' ? gpsFromPluginExif(media.metadata?.exif) : null,
        toData: jpegBlob,
      })
    },
  }
}
