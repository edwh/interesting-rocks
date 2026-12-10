// The position and size read out of a photo's own file (photos.md sections 4 and 5), the metadata taken out before it is
// kept, and the preparation every capture adapter shares (AU-PHOTO-05's core half). Positions are synthetic.
import { describe, expect, it } from 'vitest'
import type { PhotoData } from '../ports/upload'
import { gpsFromPluginExif, isJpeg, readJpeg, stripJpegMetadata } from './jpeg'
import { makeTestJpeg } from './jpeg.testkit'
import { photoPosition } from './position'
import { preparePhoto, type RedrawFn } from './prepare'

const data = (b: Uint8Array): PhotoData => ({ size: b.length, arrayBuffer: async () => b.slice().buffer })
const bytesOf = async (d: PhotoData): Promise<Uint8Array> => new Uint8Array(await d.arrayBuffer())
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
    const out = stripJpegMetadata(withMeta)
    expect(out).toEqual(plain)
    expect(readJpeg(out)).toEqual({ width: 1200, height: 900, orientation: 1, gps: null })
    expect(stripJpegMetadata(plain)).toBe(plain)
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

  it('AU-PHOTO-05 shorter than 400 px on its long side is too small; empty or unreadable is read_failed [REQ-22]', async () => {
    expect(await preparePhoto(data(asJpeg(399, 300)), { ...base, source: 'camera' })).toEqual({ ok: false, problem: 'too_small' })
    expect((await preparePhoto(data(asJpeg(400, 300)), { ...base, source: 'camera' })).ok).toBe(true)
    expect(await preparePhoto(data(new Uint8Array([0x89, 0x50])), { ...base, source: 'library', redraw: redrawTo(300, 200) })).toEqual({ ok: false, problem: 'too_small' })
    expect(await preparePhoto(data(new Uint8Array(0)), { ...base, source: 'library' })).toEqual({ ok: false, problem: 'read_failed' })
    const broken: PhotoData = { size: 10, arrayBuffer: () => Promise.reject(new Error('gone')) }
    expect(await preparePhoto(broken, { ...base, source: 'library' })).toEqual({ ok: false, problem: 'read_failed' })
  })
})
