// A JPEG's headers made byte by byte for tests: SOI, APP0 (JFIF), an optional APP1 EXIF block (Orientation and a GPS block
// written as cameras write them, big- or little-endian), an optional comment, SOF0 with the size, SOS, a few bytes of
// "image data" and EOI. Not decodable as a picture: the header readers never decode pixels.

export interface TestJpeg {
  width: number
  height: number
  orientation?: number
  gps?: { lat: number; lon: number; accuracyM?: number }
  comment?: string
  littleEndian?: boolean
  /** The frame marker: 0xc0 (baseline, the default), 0xc1 (extended), 0xc2 (progressive) and so on. */
  sof?: number
  /** Colour components: 3 (the default), 1 (grey) or 4 (CMYK). */
  components?: number
  /** An APP2 segment written after APP0 (a multi-picture index, MPF, or an ICC profile). */
  app2?: number[]
  /** The bytes of the scan (the "image data") in place of the default few. */
  scan?: number[]
}

function seg(marker: number, body: number[]): number[] {
  const len = body.length + 2
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...body]
}

function exif(o: TestJpeg): number[] {
  const le = o.littleEndian === true
  const out: number[] = []
  const w16 = (v: number): void => void (le ? out.push(v & 0xff, (v >> 8) & 0xff) : out.push((v >> 8) & 0xff, v & 0xff))
  const w32 = (v: number): void => void (le ? out.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff) : out.push((v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff))
  const entry = (tag: number, type: number, count: number, value: number, inlineShort = false): void => {
    w16(tag)
    w16(type)
    w32(count)
    if (inlineShort) {
      w16(value)
      w16(0)
    } else w32(value)
  }
  const ascii = (tag: number, c: string): void => {
    w16(tag)
    w16(2)
    w32(2)
    out.push(c.charCodeAt(0), 0, 0, 0)
  }
  // TIFF header
  out.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]))
  w16(42)
  w32(8)
  const ifd0Count = (o.orientation !== undefined ? 1 : 0) + (o.gps ? 1 : 0)
  const gpsIfd = 8 + 2 + ifd0Count * 12 + 4
  w16(ifd0Count)
  if (o.orientation !== undefined) entry(0x0112, 3, 1, o.orientation, true)
  if (o.gps) entry(0x8825, 4, 1, gpsIfd)
  w32(0)
  if (o.gps) {
    const g = o.gps
    const n = 4 + (g.accuracyM !== undefined ? 1 : 0)
    const data = gpsIfd + 2 + n * 12 + 4
    const dms = (v: number): [number, number][] => {
      const a = Math.abs(v)
      const d = Math.floor(a)
      const m = Math.floor((a - d) * 60)
      const s = Math.round(((a - d) * 60 - m) * 60 * 10000)
      return [[d, 1], [m, 1], [s, 10000]]
    }
    w16(n)
    ascii(1, g.lat < 0 ? 'S' : 'N')
    entry(2, 5, 3, data)
    ascii(3, g.lon < 0 ? 'W' : 'E')
    entry(4, 5, 3, data + 24)
    if (g.accuracyM !== undefined) entry(0x1f, 5, 1, data + 48)
    w32(0)
    for (const [a, b] of [...dms(g.lat), ...dms(g.lon)]) {
      w32(a)
      w32(b)
    }
    if (g.accuracyM !== undefined) {
      w32(Math.round(g.accuracyM * 10))
      w32(10)
    }
  }
  return [0x45, 0x78, 0x69, 0x66, 0, 0, ...out]
}

/** The body of an APP2 multi-picture index (CIPA DC-007, big-endian) naming two pictures: this one and one after it. */
function mpfIndex(firstLen: number, secondLen: number, tiffAt: number): number[] {
  const out: number[] = []
  const w16 = (v: number): void => void out.push((v >> 8) & 0xff, v & 0xff)
  const w32 = (v: number): void => void out.push((v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff)
  out.push(0x4d, 0x50, 0x46, 0) // "MPF\0"
  out.push(0x4d, 0x4d)
  w16(42)
  w32(8)
  w16(3)
  w16(0xb000) // MPFVersion "0100"
  w16(7)
  w32(4)
  out.push(0x30, 0x31, 0x30, 0x30)
  w16(0xb001) // NumberOfImages
  w16(4)
  w32(1)
  w32(2)
  w16(0xb002) // MPEntry, two of 16 bytes
  w16(7)
  w32(32)
  w32(8 + 2 + 3 * 12 + 4)
  w32(0)
  // the primary picture (baseline, representative), then the second, its offset counted from the TIFF header
  w32(0x20030000)
  w32(firstLen)
  w32(0)
  w16(0)
  w16(0)
  w32(0x00020002)
  w32(secondLen)
  w32(firstLen - tiffAt)
  w16(0)
  w16(0)
  return out
}

/**
 * A multi-picture file as phones write them: the first JPEG with an APP2 multi-picture index naming the second, and the
 * second JPEG (its own EXIF, with a position when given) straight after the first one's end-of-image marker.
 */
export function makeMultiPicture(first: TestJpeg, second: TestJpeg): { file: Uint8Array; second: Uint8Array } {
  const two = makeTestJpeg(second)
  // SOI (2), APP0 (18), the APP2 marker and length (4), "MPF\0" (4): the TIFF header of the index starts at byte 28
  const placeholder = makeTestJpeg({ ...first, app2: mpfIndex(0, two.length, 28) })
  const one = makeTestJpeg({ ...first, app2: mpfIndex(placeholder.length, two.length, 28) })
  const file = new Uint8Array(one.length + two.length)
  file.set(one, 0)
  file.set(two, one.length)
  return { file, second: two }
}

/** The bytes of a JPEG with these headers. */
export function makeTestJpeg(o: TestJpeg): Uint8Array {
  const bytes: number[] = [0xff, 0xd8]
  bytes.push(...seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]))
  if (o.app2 !== undefined) bytes.push(...seg(0xe2, o.app2))
  if (o.orientation !== undefined || o.gps) bytes.push(...seg(0xe1, exif(o)))
  if (o.comment !== undefined) bytes.push(...seg(0xfe, [...o.comment].map((c) => c.charCodeAt(0) & 0xff)))
  const n = o.components ?? 3
  const comps = Array.from({ length: n }, (_, k) => [k + 1, k === 0 && n >= 3 ? 0x22 : 0x11, k === 0 ? 0 : 1]).flat()
  bytes.push(...seg(o.sof ?? 0xc0, [8, (o.height >> 8) & 0xff, o.height & 0xff, (o.width >> 8) & 0xff, o.width & 0xff, n, ...comps]))
  bytes.push(...seg(0xda, [n, ...Array.from({ length: n }, (_, k) => [k + 1, k === 0 ? 0 : 0x11]).flat(), 0, 0x3f, 0]))
  bytes.push(...(o.scan ?? [0x12, 0x34, 0xff, 0x00, 0x56]), 0xff, 0xd9)
  return new Uint8Array(bytes)
}
