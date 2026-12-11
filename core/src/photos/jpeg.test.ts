// The position and size read out of a photo's own file (photos.md sections 4 and 5), the metadata taken out before it is
// kept, and the preparation every capture adapter shares (AU-PHOTO-05's core half). Positions are synthetic.
import { describe, expect, it } from 'vitest'
import type { PhotoData } from '../ports/upload'
import { gpsFromPluginExif, isJpeg, plainJpeg, readJpeg } from './jpeg'
import { makeMultiPicture, makeTestJpeg } from './jpeg.testkit'
import { photoPosition } from './position'
import { preparePhoto, type RedrawFn } from './prepare'

const data = (b: Uint8Array): PhotoData => ({ size: b.length, arrayBuffer: async () => b.slice().buffer })
const bytesOf = async (d: PhotoData): Promise<Uint8Array> => new Uint8Array(await d.arrayBuffer())
/** The EXIF signature ("Exif\0\0"). */
const EXIF = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0])
/** True when `needle` appears in `hay` as a run of bytes. */
function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let k = 0; k < needle.length; k++) if (hay[i + k] !== needle[k]) continue outer
    return true
  }
  return false
}
const fromFile = (file: { lat: number; lon: number; accuracyM?: number } | null) =>
  photoPosition({ source: 'library', send: true, fix: null, permission: 'granted', nowMs: 0, file })

describe('the position in a photo file', () => {
  it('CU-PHOTO-02 a JPEG with GPS EXIF gives its position, south and west signed, in either byte order [REQ-22] [REQ-14]', () => {
    for (const littleEndian of [false, true]) {
      const info = readJpeg(makeTestJpeg({ width: 1600, height: 1200, gps: { lat: 51.50741, lon: -0.12771, accuracyM: 6.5 }, littleEndian }))
      expect(info?.width).toBe(1600)
      expect(info?.height).toBe(1200)
      expect(info?.gps?.lat).toBeCloseTo(51.50741, 5)
      expect(info?.gps?.lon).toBeCloseTo(-0.12771, 5)
      expect(info?.gps?.accuracyM).toBe(6.5)
      expect(fromFile(info!.gps)).toEqual({ lat: 51.50741, lon: -0.12771, accuracyM: 7, from: 'file' })
    }
    const south = readJpeg(makeTestJpeg({ width: 800, height: 600, gps: { lat: -33.85, lon: 151.21 } }))
    expect(south?.gps?.lat).toBeCloseTo(-33.85, 5)
    expect(south?.gps?.accuracyM).toBeUndefined()
    expect(fromFile(south!.gps)).toEqual({ lat: -33.85, lon: 151.21, from: 'file' })
  })

  it('CU-PHOTO-02 a JPEG without GPS gives none, and a position of 0, 0 is an empty block, not a place [REQ-22]', () => {
    const none = readJpeg(makeTestJpeg({ width: 800, height: 600, orientation: 1 }))
    expect(none).toEqual({ width: 800, height: 600, orientation: 1, gps: null })
    expect(fromFile(none!.gps)).toBeNull()
    expect(readJpeg(makeTestJpeg({ width: 800, height: 600 }))?.gps).toBeNull()
    const zero = readJpeg(makeTestJpeg({ width: 800, height: 600, gps: { lat: 0, lon: 0 } }))
    expect(zero?.gps).toEqual({ lat: 0, lon: 0 })
    expect(fromFile(zero!.gps)).toBeNull()
  })

  it('reads the Orientation tag, refuses what is not a JPEG, and survives cut-off files', () => {
    expect(readJpeg(makeTestJpeg({ width: 4000, height: 3000, orientation: 6 }))?.orientation).toBe(6)
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    expect(isJpeg(png)).toBe(false)
    expect(readJpeg(png)).toBeNull()
    const full = makeTestJpeg({ width: 800, height: 600, gps: { lat: 51.5, lon: -0.1 } })
    for (let n = 0; n < full.length; n += 7) expect(() => readJpeg(full.subarray(0, n))).not.toThrow()
  })

  it('takes out the EXIF, XMP and comment segments and keeps everything else byte for byte [REQ-14]', () => {
    const withMeta = makeTestJpeg({ width: 1200, height: 900, gps: { lat: 51.5, lon: -0.1 }, orientation: 1, comment: 'hello' })
    const plain = makeTestJpeg({ width: 1200, height: 900 })
    const out = plainJpeg(withMeta)
    expect(out).toEqual(plain)
    expect(readJpeg(out!)).toEqual({ width: 1200, height: 900, orientation: 1, gps: null })
    expect(plainJpeg(plain)).toBe(plain)
  })

  it('CU-PHOTO-13 a plain JPEG followed by anything (a second picture with its own position) ends at the end-of-image marker that closes its picture: no byte of what follows is kept [REQ-22][REQ-14]', () => {
    // the scan holds stuffed bytes (FF 00) and restart markers (FF D0 to FF D7), which are data, not the end
    const scan = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd7, 0x78, 0xff, 0xff, 0xd1, 0x9a]
    const first = makeTestJpeg({ width: 1200, height: 900, gps: { lat: 51.5, lon: -0.1 }, scan })
    const second = makeTestJpeg({ width: 640, height: 480, gps: { lat: 52.25, lon: -1.75 } })
    const file = new Uint8Array(first.length + second.length)
    file.set(first, 0)
    file.set(second, first.length)
    const out = plainJpeg(file)
    expect(out).toEqual(makeTestJpeg({ width: 1200, height: 900, scan }))
    expect(contains(out!, second)).toBe(false)
    expect(contains(out!, EXIF)).toBe(false)
    expect(out!.subarray(out!.length - 2)).toEqual(new Uint8Array([0xff, 0xd9]))
    // grey (one component) and extended sequential (SOF1) are plain too, and a baseline file of several scans keeps them all
    expect(plainJpeg(makeTestJpeg({ width: 800, height: 600, components: 1 }))).not.toBeNull()
    expect(plainJpeg(makeTestJpeg({ width: 800, height: 600, sof: 0xc1 }))).not.toBeNull()
    const twoScans = makeTestJpeg({ width: 800, height: 600, scan: [0x11, 0xff, 0xc4, 0, 3, 0, 0xff, 0xda, 0, 8, 1, 2, 0x11, 0, 0x3f, 0, 0x22] })
    expect(plainJpeg(twoScans)).toEqual(twoScans)
  })

  it('CU-PHOTO-13 a JPEG that is not plain gives null (it is redrawn): progressive, four components, a multi-picture index, any other frame, and anything the walk cannot follow [REQ-22][REQ-14]', () => {
    const base = { width: 1200, height: 900 }
    expect(plainJpeg(makeTestJpeg({ ...base, sof: 0xc2 }))).toBeNull() // progressive
    expect(plainJpeg(makeTestJpeg({ ...base, components: 4 }))).toBeNull() // CMYK
    expect(plainJpeg(makeTestJpeg({ ...base, components: 2 }))).toBeNull()
    for (const sof of [0xc3, 0xc5, 0xc9, 0xca]) expect(plainJpeg(makeTestJpeg({ ...base, sof })), sof.toString(16)).toBeNull()
    expect(plainJpeg(makeMultiPicture(base, { width: 640, height: 480, gps: { lat: 52.25, lon: -1.75 } }).file)).toBeNull()
    // an ICC profile in APP2 is not a multi-picture index: kept
    const icc = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0, 1, 1, 9, 9]
    expect(plainJpeg(makeTestJpeg({ ...base, app2: icc }))).toEqual(makeTestJpeg({ ...base, app2: icc }))
    const ok = makeTestJpeg(base)
    // cut off anywhere before its end-of-image marker
    for (let n = 3; n < ok.length - 1; n++) expect(plainJpeg(ok.subarray(0, n)), String(n)).toBeNull()
    // a length running past the end; a stray marker before the frame; a scan before the frame; two frames
    const long = ok.slice()
    long[5] = 0xff
    expect(plainJpeg(long)).toBeNull()
    expect(plainJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd0, ...ok.subarray(2)]))).toBeNull()
    expect(plainJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, ...ok.subarray(2)]))).toBeNull()
    const sof = ok.indexOf(0xc0, 2) - 1
    const frame = ok.subarray(sof, sof + 19)
    expect(plainJpeg(new Uint8Array([...ok.subarray(0, sof), ...frame, ...ok.subarray(sof)]))).toBeNull()
    expect(plainJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
  })

  it('reads the camera plugin\'s metadata as Android and the iPhone give it, as an object or as text', () => {
    const android = { GPSLatitude: '51/1,30/1,26676/1000', GPSLatitudeRef: 'N', GPSLongitude: '0/1,7/1,39756/1000', GPSLongitudeRef: 'W', GPSHPositioningError: '5/1', Make: 'x' }
    for (const v of [android, JSON.stringify(android)]) {
      const p = gpsFromPluginExif(v)
      expect(p?.lat).toBeCloseTo(51.50741, 4)
      expect(p?.lon).toBeCloseTo(-0.12771, 4)
      expect(p?.accuracyM).toBe(5)
    }
    const ios = { ExposureTime: 0.01, GPS: { Latitude: 33.85, LatitudeRef: 'S', Longitude: 151.21, LongitudeRef: 'E', HPositioningError: 4.2 } }
    expect(gpsFromPluginExif(ios)).toEqual({ lat: -33.85, lon: 151.21, accuracyM: 4.2 })
    for (const nothing of [undefined, null, '', 'not json', {}, { GPS: {} }, { GPSLatitude: 'x' }, []]) expect(gpsFromPluginExif(nothing)).toBeNull()
  })
})

describe('preparing a photo', () => {
  const asJpeg = (w: number, h: number) => makeTestJpeg({ width: w, height: h })
  const redrawTo = (w: number, h: number): RedrawFn => async () => ({ data: data(asJpeg(w, h)), width: w, height: h })
  const failing: RedrawFn = async () => null
  const base = { toData: data, redraw: failing }

  it('AU-PHOTO-05 an upright JPEG within 2048 px is kept as it is, without its metadata; a chosen one keeps its file position [REQ-22]', async () => {
    const src = makeTestJpeg({ width: 2048, height: 1536, gps: { lat: 51.5, lon: -0.1 }, orientation: 1 })
    const chosen = await preparePhoto(data(src), { ...base, source: 'library' })
    expect(chosen.ok).toBe(true)
    if (!chosen.ok) return
    expect(chosen.photo).toMatchObject({ width: 2048, height: 1536 })
    expect(chosen.photo.filePos?.lat).toBeCloseTo(51.5, 5)
    expect(readJpeg(await bytesOf(chosen.photo.data))?.gps).toBeNull()
    // a camera photo never takes the file's position: it gets the phone's fix by the report rule
    const taken = await preparePhoto(data(src), { ...base, source: 'camera' })
    expect(taken.ok && taken.photo.filePos).toBeNull()
    // the plugin's own metadata wins for a chosen photo
    const plug = await preparePhoto(data(src), { ...base, source: 'library', pluginPos: { lat: 52, lon: 1 } })
    expect(plug.ok && plug.photo.filePos).toEqual({ lat: 52, lon: 1 })
  })

  it('AU-PHOTO-05 a non-JPEG, a larger one or a turned one is drawn once through the canvas; one that cannot be is bad_format [REQ-22]', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    const calls: { turn: boolean; maxSide: number }[] = []
    const redraw: RedrawFn = async (_d, o) => {
      calls.push({ turn: o.turn, maxSide: o.maxSide })
      return { data: data(asJpeg(1600, 1200)), width: 1600, height: 1200 }
    }
    expect((await preparePhoto(data(png), { ...base, source: 'library', redraw })).ok).toBe(true)
    expect((await preparePhoto(data(asJpeg(4032, 3024)), { ...base, source: 'camera', redraw })).ok).toBe(true)
    expect((await preparePhoto(data(makeTestJpeg({ width: 1200, height: 900, orientation: 6 })), { ...base, source: 'library', redraw })).ok).toBe(true)
    expect(calls).toEqual([
      { turn: true, maxSide: 2048 },
      { turn: true, maxSide: 2048 },
      { turn: true, maxSide: 2048 },
    ])
    // the plugin has already turned the pixels: a tag left behind is ignored, not applied twice
    const upright = await preparePhoto(data(makeTestJpeg({ width: 1200, height: 900, orientation: 6 })), { ...base, source: 'camera', redraw, upright: true })
    expect(upright.ok && upright.photo.width).toBe(1200)
    expect(calls).toHaveLength(3)
    expect(await preparePhoto(data(png), { ...base, source: 'library' })).toEqual({ ok: false, problem: 'bad_format' })
    const notJpegOut: RedrawFn = async () => ({ data: data(png), width: 900, height: 900 })
    expect(await preparePhoto(data(png), { ...base, source: 'library', redraw: notJpegOut })).toEqual({ ok: false, problem: 'bad_format' })
    const throws: RedrawFn = async () => {
      throw new Error('decode')
    }
    expect(await preparePhoto(data(png), { ...base, source: 'library', redraw: throws })).toEqual({ ok: false, problem: 'bad_format' })
  })

  it('AU-PHOTO-14 a multi-picture file whose second picture holds a position is redrawn: no byte of the second reaches what is kept [REQ-22][REQ-14]', async () => {
    const { file, second } = makeMultiPicture({ width: 2048, height: 1536 }, { width: 640, height: 480, gps: { lat: 52.25, lon: -1.75 } })
    expect(readJpeg(second)?.gps?.lat).toBeCloseTo(52.25, 5)
    const calls: { turn: boolean; maxSide: number }[] = []
    const fresh = asJpeg(2048, 1536)
    const redraw: RedrawFn = async (_d, o) => {
      calls.push({ turn: o.turn, maxSide: o.maxSide })
      return { data: data(fresh), width: 2048, height: 1536 }
    }
    const r = await preparePhoto(data(file), { ...base, source: 'library', redraw })
    expect(calls).toEqual([{ turn: true, maxSide: 2048 }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const kept = await bytesOf(r.photo.data)
    expect(kept).toEqual(fresh)
    expect(contains(kept, second)).toBe(false)
    expect(contains(kept, EXIF)).toBe(false)
    // without the index, a picture appended after the end is cut off at the end-of-image marker, on the plain path
    const one = makeTestJpeg({ width: 2048, height: 1536, gps: { lat: 51.5, lon: -0.1 } })
    const joined = new Uint8Array([...one, ...second])
    const plain = await preparePhoto(data(joined), { ...base, source: 'library', redraw })
    expect(calls).toHaveLength(1)
    expect(plain.ok).toBe(true)
    if (!plain.ok) return
    const out = await bytesOf(plain.photo.data)
    expect(out).toEqual(makeTestJpeg({ width: 2048, height: 1536 }))
    expect(contains(out, second)).toBe(false)
    // the first picture's own position is still read for a chosen photo, before anything is taken out
    expect(plain.photo.filePos?.lat).toBeCloseTo(51.5, 5)
  })

  it('AU-PHOTO-14 a progressive JPEG and a four-component one within 2048 px are redrawn into a new plain file; one that cannot be drawn is bad_format [REQ-22][REQ-14]', async () => {
    for (const extra of [{ sof: 0xc2 }, { components: 4 }]) {
      const calls: boolean[] = []
      const redraw: RedrawFn = async (_d, o) => {
        calls.push(o.turn)
        return { data: data(asJpeg(1200, 900)), width: 1200, height: 900 }
      }
      const r = await preparePhoto(data(makeTestJpeg({ width: 1200, height: 900, ...extra })), { ...base, source: 'library', redraw })
      expect(calls, JSON.stringify(extra)).toEqual([true])
      expect(r.ok && (await bytesOf(r.photo.data))).toEqual(asJpeg(1200, 900))
      expect(await preparePhoto(data(makeTestJpeg({ width: 1200, height: 900, ...extra })), { ...base, source: 'camera' })).toEqual({ ok: false, problem: 'bad_format' })
    }
  })

  it('AU-PHOTO-05 shorter than 400 px on its long side is too small; empty or unreadable is read_failed [REQ-22]', async () => {
    expect(await preparePhoto(data(asJpeg(399, 300)), { ...base, source: 'camera' })).toEqual({ ok: false, problem: 'too_small' })
    expect((await preparePhoto(data(asJpeg(400, 300)), { ...base, source: 'camera' })).ok).toBe(true)
    expect(await preparePhoto(data(new Uint8Array([0x89, 0x50])), { ...base, source: 'library', redraw: redrawTo(300, 200) })).toEqual({ ok: false, problem: 'too_small' })
    expect(await preparePhoto(data(new Uint8Array(0)), { ...base, source: 'library' })).toEqual({ ok: false, problem: 'read_failed' })
    const broken: PhotoData = { size: 10, arrayBuffer: () => Promise.reject(new Error('gone')) }
    expect(await preparePhoto(broken, { ...base, source: 'library' })).toEqual({ ok: false, problem: 'read_failed' })
  })
})
