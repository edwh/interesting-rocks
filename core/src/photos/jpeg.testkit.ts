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

/** The bytes of a JPEG with these headers. */
export function makeTestJpeg(o: TestJpeg): Uint8Array {
  const bytes: number[] = [0xff, 0xd8]
  bytes.push(...seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]))
  if (o.orientation !== undefined || o.gps) bytes.push(...seg(0xe1, exif(o)))
  if (o.comment !== undefined) bytes.push(...seg(0xfe, [...o.comment].map((c) => c.charCodeAt(0) & 0xff)))
  bytes.push(...seg(0xc0, [8, (o.height >> 8) & 0xff, o.height & 0xff, (o.width >> 8) & 0xff, o.width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]))
  bytes.push(...seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]))
  bytes.push(0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9)
  return new Uint8Array(bytes)
}
