// The phone's camera and photo picker through @capacitor/camera 8.2 (photos.md sections 2 and 4): takePhoto and
// chooseFromGallery (getPhoto and pickImages are deprecated), both made small by the plugin itself (targetWidth and
// targetHeight 2048, quality 85, correctOrientation), never saved to the gallery. chooseFromGallery has no encodingType and
// no saveToGallery: it never writes to the gallery, and what it hands back is checked by its first bytes like everything
// else (core preparePhoto). On Android the system camera and the system photo picker do the work, so the app holds and asks
// no permission; on an iPhone the system asks once for the camera, with the purpose string of section 13.
// The plugin's errors carry codes: 0003 camera refused (now or before), 0005 library refused, 0006 cancelled, 0007 no camera,
// 0008 bad image data, 0010 failed, 0011 not found.
import type { CapturePort, CaptureResult, CaptureSource, PhotoData } from '@rocks/core/ports'
import { gpsFromPluginExif, preparePhoto, PHOTO_MAX_SIDE, type RedrawFn } from '@rocks/core/photos'
import { canvasRedraw, jpegBlob } from './redraw'

/** The part of a MediaResult this adapter reads. */
export interface PluginMedia {
  webPath?: string
  uri?: string
  metadata?: { format?: string; exif?: unknown }
}
export interface CameraLike {
  takePhoto(o: Record<string, unknown>): Promise<PluginMedia>
  chooseFromGallery(o: Record<string, unknown>): Promise<{ results: PluginMedia[] }>
}

// The plugin's enums, written out so no enum import is needed (EncodingType.JPEG, MediaTypeSelection.Photo).
const JPEG = 0
const PHOTO = 0
const SMALL = { quality: 85, targetWidth: PHOTO_MAX_SIDE, targetHeight: PHOTO_MAX_SIDE, correctOrientation: true, editable: 'no' }
export const TAKE_OPTIONS = { ...SMALL, encodingType: JPEG, saveToGallery: false, includeMetadata: false }
export const CHOOSE_OPTIONS = { ...SMALL, mediaType: PHOTO, allowMultipleSelection: false, includeMetadata: true }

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

export interface PhoneCaptureDeps {
  load?: () => Promise<{ p: CameraLike }>
  read?: (m: PluginMedia) => Promise<PhotoData>
  redraw?: RedrawFn
}

export function createPhoneCapture(deps: PhoneCaptureDeps = {}): CapturePort {
  const load = deps.load ?? loadCamera
  const read = deps.read ?? fetchMedia
  const redraw = deps.redraw ?? canvasRedraw
  return {
    async capture(source: CaptureSource): Promise<CaptureResult> {
      let media: PluginMedia | undefined
      try {
        const { p } = await load()
        media = source === 'camera' ? await p.takePhoto(TAKE_OPTIONS) : (await p.chooseFromGallery(CHOOSE_OPTIONS)).results[0]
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
