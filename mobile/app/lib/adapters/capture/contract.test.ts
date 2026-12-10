// The capture port (photos.md sections 2 and 4, build step 7): the phone's adapter over a fake camera plugin, the browser's
// over a fake file chooser, and the fake, held to the same contract (D-ARCH-04). The canvas is the WebView's; here it is a
// fake redraw, so what is proved is when the canvas is used and what comes of its answer. Positions are synthetic.
import { describe, expect, it } from 'vitest'
import type { CapturePort, CaptureResult, PhotoData } from '@rocks/core/ports'
import { readJpeg, type RedrawFn } from '@rocks/core/photos'
import { makeTestJpeg, type TestJpeg } from '@rocks/core/photos/jpeg.testkit'
import { createBrowserCapture } from './browser'
import { FakeCapture } from './fake'
import { CHOOSE_OPTIONS, PICK_OPTIONS_ANDROID, TAKE_OPTIONS, createPhoneCapture, mediaShape, problemOf, type CameraLike, type LegacyPhoto, type MediaShape, type PluginMedia } from './phone'

const blob = (b: Uint8Array): Blob => new Blob([b as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })
const bytesOf = async (d: PhotoData): Promise<Uint8Array> => new Uint8Array(await d.arrayBuffer())
const jpeg = (w: number, h: number, extra: Partial<TestJpeg> = {}): Uint8Array => makeTestJpeg({ width: w, height: h, ...extra })
const redrawn: RedrawFn = async () => ({ data: blob(jpeg(1600, 1200)), width: 1600, height: 1200 })
const cannotDraw: RedrawFn = async () => null

function plugin(o: { take?: () => Promise<PluginMedia>; choose?: () => Promise<{ results: PluginMedia[] }>; pick?: () => Promise<LegacyPhoto> }): { cam: CameraLike; calls: [string, Record<string, unknown>][] } {
  const calls: [string, Record<string, unknown>][] = []
  const cam: CameraLike = {
    getPhoto: async (opts) => {
      calls.push(['getPhoto', opts])
      return (o.pick ?? (() => Promise.reject(new Error('no pick'))))()
    },
    takePhoto: async (opts) => {
      calls.push(['takePhoto', opts])
      return (o.take ?? (() => Promise.reject(new Error('no take'))))()
    },
    chooseFromGallery: async (opts) => {
      calls.push(['chooseFromGallery', opts])
      return (o.choose ?? (() => Promise.reject(new Error('no choose'))))()
    },
  }
  return { cam, calls }
}
const coded = (code: string, message = 'x'): Error => Object.assign(new Error(message), { code })

/** The phone's adapter; `ios` true unless said (the iPhone chooses through chooseFromGallery, Android through getPhoto). */
function phone(cam: CameraLike, files: Record<string, Uint8Array>, redraw: RedrawFn = cannotDraw, ios = true): CapturePort {
  return createPhoneCapture({
    load: async () => ({ p: cam }),
    read: async (m) => {
      const b = files[m.webPath ?? '']
      if (b === undefined) throw new Error('missing')
      return blob(b)
    },
    redraw,
    ios,
  })
}

describe('the capture port', () => {
  it('AU-PHOTO-05 the phone asks the plugin for a small upright JPEG, never saved to the gallery, with metadata only for a chosen photo [REQ-22]', async () => {
    const { cam, calls } = plugin({
      take: async () => ({ webPath: 'w/take.jpg' }),
      choose: async () => ({ results: [{ webPath: 'w/pick.jpg', metadata: { format: 'jpeg', exif: { GPS: { Latitude: 51.5, LatitudeRef: 'N', Longitude: 0.1, LongitudeRef: 'W' } } } }] }),
    })
    const port = phone(cam, { 'w/take.jpg': jpeg(2048, 1536, { gps: { lat: 10, lon: 10 } }), 'w/pick.jpg': jpeg(1536, 2048) })
    const taken = await port.capture('camera')
    expect(taken.ok).toBe(true)
    if (taken.ok) {
      expect(taken.photo.filePos).toBeNull()
      expect(readJpeg(await bytesOf(taken.photo.data))?.gps).toBeNull()
    }
    const chosen = await port.capture('library')
    expect(chosen.ok && chosen.photo.filePos).toEqual({ lat: 51.5, lon: -0.1 })
    expect(calls.map((c) => c[0])).toEqual(['takePhoto', 'chooseFromGallery'])
    expect(TAKE_OPTIONS).toMatchObject({ targetWidth: 2048, targetHeight: 2048, quality: 85, correctOrientation: true, encodingType: 0, saveToGallery: false, includeMetadata: false })
    expect(CHOOSE_OPTIONS).toMatchObject({ targetWidth: 2048, targetHeight: 2048, quality: 85, correctOrientation: true, includeMetadata: true, allowMultipleSelection: false, mediaType: 0 })
    expect(CHOOSE_OPTIONS).not.toHaveProperty('saveToGallery')
  })

  it('AU-PHOTO-05 camera refused (now or before), no camera, cancelled and failures each come back as their problem [REQ-22]', async () => {
    const cases: [unknown, CaptureResult][] = [
      [coded('OS-PLUG-CAMR-0003'), { ok: false, problem: 'camera_denied' }],
      [coded('OS-PLUG-CAMR-0006'), { ok: false, problem: 'cancelled' }],
      [new Error('User cancelled photos app'), { ok: false, problem: 'cancelled' }],
      [coded('OS-PLUG-CAMR-0007'), { ok: false, problem: 'camera_none' }],
      [coded('OS-PLUG-CAMR-0008'), { ok: false, problem: 'bad_format' }],
      [coded('OS-PLUG-CAMR-0010'), { ok: false, problem: 'read_failed' }],
      [coded('OS-PLUG-CAMR-0005'), { ok: false, problem: 'read_failed' }],
      ['odd', { ok: false, problem: 'read_failed' }],
    ]
    for (const [err, want] of cases) {
      expect(problemOf(err)).toEqual(want)
      const { cam } = plugin({ take: () => Promise.reject(err) })
      expect(await phone(cam, {}).capture('camera')).toEqual(want)
    }
    // the picker closed with nothing chosen
    const { cam } = plugin({ choose: async () => ({ results: [] }) })
    expect(await phone(cam, {}).capture('library')).toEqual({ ok: false, problem: 'cancelled' })
    // the plugin's file cannot be read
    const { cam: gone } = plugin({ take: async () => ({ webPath: 'w/none.jpg' }) })
    expect(await phone(gone, {}).capture('camera')).toEqual({ ok: false, problem: 'read_failed' })
  })

  it('AU-PHOTO-05 a non-JPEG is drawn through the canvas or refused, and a too small one is refused, on the phone and in the browser [REQ-22]', async () => {
    const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])
    const { cam } = plugin({ choose: async () => ({ results: [{ webPath: 'w/a.heic' }] }) })
    const ok = await phone(cam, { 'w/a.heic': heic }, redrawn).capture('library')
    expect(ok.ok && [ok.photo.width, ok.photo.height]).toEqual([1600, 1200])
    expect(await phone(cam, { 'w/a.heic': heic }, cannotDraw).capture('library')).toEqual({ ok: false, problem: 'bad_format' })
    const { cam: small } = plugin({ take: async () => ({ webPath: 'w/s.jpg' }) })
    expect(await phone(small, { 'w/s.jpg': jpeg(320, 240) }).capture('camera')).toEqual({ ok: false, problem: 'too_small' })

    const browser = (file: Uint8Array | null, redraw: RedrawFn = cannotDraw): CapturePort =>
      createBrowserCapture({ pick: async () => (file === null ? null : blob(file)), redraw })
    expect(await browser(heic, cannotDraw).capture('library')).toEqual({ ok: false, problem: 'bad_format' })
    expect((await browser(heic, redrawn).capture('library')).ok).toBe(true)
    expect(await browser(jpeg(300, 200)).capture('camera')).toEqual({ ok: false, problem: 'too_small' })
    expect(await browser(null).capture('library')).toEqual({ ok: false, problem: 'cancelled' })
    const withGps = await browser(jpeg(1200, 900, { gps: { lat: 51.5, lon: -0.1 } })).capture('library')
    expect(withGps.ok && withGps.photo.filePos?.lat).toBeCloseTo(51.5, 5)
    const camera = await browser(jpeg(1200, 900, { gps: { lat: 51.5, lon: -0.1 } })).capture('camera')
    expect(camera.ok && camera.photo.filePos).toBeNull()
    const failing = createBrowserCapture({ pick: () => Promise.reject(new Error('no')) })
    expect(await failing.capture('library')).toEqual({ ok: false, problem: 'read_failed' })
  })

  it('AU-PHOTO-05 on Android a chosen photo, a HEIC too, comes back from the plugin as a small upright JPEG (getPhoto from the photo picker), as EM-PHOTO-03 found it must [REQ-22]', async () => {
    // What Android's plugin did on the emulator (EM-PHOTO-02 and 03, 10 December 2026): chooseFromGallery ignores the target
    // size and hands back the picked file as it is, so a HEIC arrived as HEIC, which the WebView's canvas cannot draw.
    const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])
    const { cam, calls } = plugin({
      choose: async () => ({ results: [{ webPath: 'w/a.heic', metadata: { format: 'heic', exif: {} } }] }),
      pick: async () => ({ webPath: 'w/a.jpeg', format: 'jpeg', exif: { Orientation: '1', GPSLatitude: '51/1,30/1,0/1', GPSLatitudeRef: 'N', GPSLongitude: '0/1,6/1,0/1', GPSLongitudeRef: 'W' } }),
    })
    const files = { 'w/a.heic': heic, 'w/a.jpeg': jpeg(2048, 1536) }
    const chosen = await phone(cam, files, cannotDraw, false).capture('library')
    expect(chosen.ok && [chosen.photo.width, chosen.photo.height]).toEqual([2048, 1536])
    // The position the plugin reads from the file still counts (Android hides it unless the app may read it: none then).
    expect(chosen.ok && chosen.photo.filePos?.lat).toBeCloseTo(51.5, 5)
    expect(calls).toEqual([['getPhoto', PICK_OPTIONS_ANDROID]])
    expect(PICK_OPTIONS_ANDROID).toMatchObject({ source: 'PHOTOS', resultType: 'uri', width: 2048, height: 2048, quality: 85, correctOrientation: true, saveToGallery: false, allowEditing: false })
    // The camera on Android, and both on the iPhone, are as before.
    const { cam: cam2, calls: calls2 } = plugin({ take: async () => ({ webPath: 'w/a.jpeg' }), choose: async () => ({ results: [{ webPath: 'w/a.jpeg' }] }) })
    expect((await phone(cam2, files, cannotDraw, false).capture('camera')).ok).toBe(true)
    expect((await phone(cam2, files, cannotDraw, true).capture('library')).ok).toBe(true)
    expect(calls2.map((c) => c[0])).toEqual(['takePhoto', 'chooseFromGallery'])
    // Cancelled in the picker: the plugin rejects "User cancelled photos app".
    const { cam: none } = plugin({ pick: () => Promise.reject(new Error('User cancelled photos app')) })
    expect(await phone(none, {}, cannotDraw, false).capture('library')).toEqual({ ok: false, problem: 'cancelled' })
  })

  it('the fake answers what is queued, in order, and cancels when nothing is', async () => {
    const f = new FakeCapture()
    f.next({ ok: false, problem: 'camera_denied' }).next(async () => ({ ok: false, problem: 'too_small' }))
    expect(await f.capture('camera')).toEqual({ ok: false, problem: 'camera_denied' })
    expect(await f.capture('library')).toEqual({ ok: false, problem: 'too_small' })
    expect(await f.capture('library')).toEqual({ ok: false, problem: 'cancelled' })
    expect(f.calls).toEqual(['camera', 'library', 'library'])
  })

  it('AU-PHOTO-05 the debug report of a plugin answer gives its shape and never a position or a whole path [REQ-22][REQ-14]', async () => {
    const exif = { Orientation: '1', Make: 'Google', GPSLatitude: '51/1,30/1,1234/100', GPSLatitudeRef: 'N', GPSLongitude: '2/1,7/1,0/1', GPSLongitudeRef: 'W' }
    const seen: MediaShape[] = []
    const { cam } = plugin({ choose: async () => ({ results: [{ webPath: 'https://localhost/_capacitor_file_/data/user/0/app/cache/IMG_secret.jpg', metadata: { format: 'jpeg', exif } }] }) })
    const port = createPhoneCapture({
      load: async () => ({ p: cam }),
      read: async () => blob(jpeg(1600, 1200, { orientation: 6, gps: { lat: 51.51234, lon: -2.11667 } })),
      redraw: redrawn,
      inspect: (s) => seen.push(s),
      ios: true,
    })
    expect((await port.capture('library')).ok).toBe(true)
    expect(seen).toHaveLength(1)
    const s = seen[0] as MediaShape
    expect(s).toMatchObject({ source: 'library', webPath: 'https://localhost/_capacitor_file_/….jpg', exifType: 'object', exifTags: 'Make,Orientation', exifGpsTags: 4, exifGpsValues: 'empty 0, zero 0, value 4', exifOrientation: '1', format: 'jpeg', head: 'ff d8 ff e0', jpegWidth: 1600, jpegHeight: 1200, jpegOrientation: 6, jpegGps: true, jpegGpsZero: false })
    const text = JSON.stringify(s)
    for (const leak of ['51/1', '1234/100', '2/1,7/1', '51.5', '-2.1', 'IMG_secret', 'data/user']) expect(text).not.toContain(leak)
    // A string exif (the plugin's declared type) is read the same way; a failing report never stops the photo.
    const str = mediaShape('camera', { webPath: 'x', metadata: { exif: JSON.stringify({ Orientation: 6 }) } }, jpeg(800, 600))
    expect(str).toMatchObject({ exifType: 'string', exifTags: 'Orientation', exifOrientation: '6', webPath: '(1 characters, no scheme)' })
    // Redacted GPS (Android zeroes it for an app that may not read positions) is told apart from none and from a real one.
    const redacted = mediaShape('library', { webPath: 'x', metadata: { exif: { GPSLatitude: '0/1,0/1,0/1', GPSLongitude: '0/1,0/1,0/1', GPSLatitudeRef: '', GPSAltitude: null } } }, jpeg(800, 600))
    expect(redacted.exifGpsValues).toBe('empty 2, zero 2, value 0')
    expect(redacted.exifGpsValued).toBe('')
    expect(s.exifGpsValued).toBe('GPSLatitude,GPSLatitudeRef,GPSLongitude,GPSLongitudeRef')
    const zeroed = mediaShape('library', { webPath: 'x' }, jpeg(800, 600, { gps: { lat: 0, lon: 0 } }))
    expect([zeroed.jpegGps, zeroed.jpegGpsZero]).toEqual([false, true])
    const throwing = createPhoneCapture({ load: async () => ({ p: cam }), read: async () => blob(jpeg(1600, 1200)), redraw: redrawn, inspect: () => { throw new Error('x') }, ios: true })
    expect((await throwing.capture('library')).ok).toBe(true)
  })
})
