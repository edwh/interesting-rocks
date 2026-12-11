// What the app reads out of a JPEG's own bytes before it keeps or sends it (photos.md sections 4 and 5): that it is a JPEG
// at all (its first bytes FF D8 FF, whatever its name or type says), its size in pixels (the SOF segment), its EXIF
// Orientation, and the position written in its EXIF GPS block, which is the only position a chosen photo may carry. And,
// for a plain JPEG only, the same picture with the segments that hold metadata taken out (APP1: EXIF and XMP; APP13: IPTC;
// COM) and nothing after its end-of-image marker, so the phone never sends a position the person switched off inside the
// file itself; any other JPEG is redrawn (prepare.ts). The server strips every copy again (SV-PHOTO-06).
// Header parsing only: no pixel is decoded here. Nothing here logs a position.

/** A position read from a file. accuracyM only when the file gives one (EXIF GPSHPositioningError). */
export interface FilePos {
  lat: number
  lon: number
  accuracyM?: number
}

export interface JpegInfo {
  width: number
  height: number
  /** EXIF Orientation 1 to 8; 1 when the file has none. */
  orientation: number
  gps: FilePos | null
}

/** True when the bytes begin as a JPEG does (FF D8 FF). */
export function isJpeg(b: Uint8Array): boolean {
  return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
}

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
const SOS = 0xda
const EOI = 0xd9
const APP1 = 0xe1
const APP13 = 0xed
const COM = 0xfe

interface Segment {
  marker: number
  /** Index of the first FF of the marker. */
  start: number
  /** Index of the first byte of the segment's data (after the two length bytes). */
  data: number
  /** Index one past the segment's end. */
  end: number
}

/** The segments before the image data, in order; the last is SOS (or the walk stops at a broken length). */
function segments(b: Uint8Array): Segment[] {
  const out: Segment[] = []
  let i = 2
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) break
    // fill bytes: any number of FF before a marker
    let j = i + 1
    while (j < b.length && b[j] === 0xff) j++
    if (j >= b.length) break
    const marker = b[j] as number
    const start = i
    i = j + 1
    // markers with no length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (marker === EOI) break
    if (i + 1 >= b.length) break
    const len = ((b[i] as number) << 8) | (b[i + 1] as number)
    if (len < 2 || i + len > b.length) break
    out.push({ marker, start, data: i + 2, end: i + len })
    if (marker === SOS) break
    i += len
  }
  return out
}

/** Width, height, orientation and GPS of a JPEG, or null when the bytes are no JPEG or name no size. */
export function readJpeg(b: Uint8Array): JpegInfo | null {
  if (!isJpeg(b)) return null
  let width = 0
  let height = 0
  let orientation = 1
  let gps: FilePos | null = null
  for (const s of segments(b)) {
    if (SOF.has(s.marker) && s.end - s.data >= 5) {
      height = ((b[s.data + 1] as number) << 8) | (b[s.data + 2] as number)
      width = ((b[s.data + 3] as number) << 8) | (b[s.data + 4] as number)
    } else if (s.marker === APP1 && gps === null && orientation === 1 && isExif(b, s.data, s.end)) {
      const e = readExif(b.subarray(s.data + 6, s.end))
      if (e !== null) {
        orientation = e.orientation
        gps = e.gps
      }
    }
  }
  if (width <= 0 || height <= 0) return null
  return { width, height, orientation, gps }
}

function isExif(b: Uint8Array, from: number, end: number): boolean {
  return end - from >= 6 && b[from] === 0x45 && b[from + 1] === 0x78 && b[from + 2] === 0x69 && b[from + 3] === 0x66 && b[from + 4] === 0 && b[from + 5] === 0
}

/** Frame markers of a plain picture: baseline (SOF0) and extended sequential with Huffman coding (SOF1). */
const SOF_PLAIN = new Set([0xc0, 0xc1])
/** The other markers a plain picture may hold: DHT, DQT, DNL, DRI, APP0 to APP15 and COM (SOS and EOI are walked apart). */
const PLAIN_OTHER = new Set([0xc4, 0xdb, 0xdc, 0xdd, ...Array.from({ length: 16 }, (_, k) => 0xe0 + k), COM])
const APP2 = 0xe2

/** An APP2 segment holding a multi-picture index ("MPF\0", CIPA DC-007): the file holds further pictures after this one. */
function isMpf(b: Uint8Array, from: number, end: number): boolean {
  return end - from >= 4 && b[from] === 0x4d && b[from + 1] === 0x50 && b[from + 2] === 0x46 && b[from + 3] === 0
}

/**
 * A chosen JPEG as it may be sent unchanged, or null when it must be redrawn (photos.md section 4; review 4, P5). Plain
 * means: one frame, baseline or extended sequential (SOF0, SOF1), of one or three colour components, no multi-picture
 * index, and markers this walk knows, ending in the end-of-image marker that closes its picture. The scans are walked
 * byte by byte: inside entropy-coded data FF 00 and the restart markers (FF D0 to FF D7) are data, and no length in the
 * file is trusted beyond the file's end. The bytes returned are the picture from SOI to that EOI with its APP1 (EXIF,
 * XMP), APP13 (IPTC) and COM segments left out, everything else byte for byte (the JFIF header, the colour profile);
 * nothing after the EOI (a second picture with its own position, a gain map, an appended video) is ever kept. The same
 * array when nothing is left out.
 */
export function plainJpeg(b: Uint8Array): Uint8Array | null {
  if (!isJpeg(b)) return null
  const keep: [number, number][] = []
  let frame = false
  let scans = 0
  let i = 2
  for (;;) {
    if (i >= b.length || b[i] !== 0xff) return null
    let j = i + 1
    while (j < b.length && b[j] === 0xff) j++
    if (j >= b.length) return null
    const marker = b[j] as number
    const start = i
    i = j + 1
    if (marker === EOI) {
      if (!frame || scans === 0) return null
      keep.push([start, i])
      break
    }
    if (marker !== SOS && !PLAIN_OTHER.has(marker) && !SOF.has(marker)) return null
    if (i + 1 >= b.length) return null
    const len = ((b[i] as number) << 8) | (b[i + 1] as number)
    const data = i + 2
    const end = i + len
    if (len < 2 || end > b.length) return null
    if (SOF.has(marker)) {
      if (frame || !SOF_PLAIN.has(marker) || len < 8) return null
      const nf = b[data + 5] as number
      if ((nf !== 1 && nf !== 3) || len !== 8 + 3 * nf) return null
      frame = true
    } else if (marker === APP2 && isMpf(b, data, end)) {
      return null
    }
    if (marker !== APP1 && marker !== APP13 && marker !== COM) keep.push([start, end])
    i = end
    if (marker !== SOS) continue
    if (!frame) return null
    // the entropy-coded data, to the next marker that is not data
    let k = end
    for (;;) {
      if (k >= b.length) return null
      if (b[k] !== 0xff) {
        k++
        continue
      }
      let m = k + 1
      while (m < b.length && b[m] === 0xff) m++
      if (m >= b.length) return null
      const x = b[m] as number
      if (x === 0x00 || (x >= 0xd0 && x <= 0xd7)) {
        k = m + 1
        continue
      }
      break
    }
    keep.push([end, k])
    scans++
    i = k
  }
  const total = 2 + keep.reduce((n, [s, e]) => n + (e - s), 0)
  if (total === b.length) return b
  const out = new Uint8Array(total)
  out[0] = 0xff
  out[1] = 0xd8
  let at = 2
  for (const [s, e] of keep) {
    out.set(b.subarray(s, e), at)
    at += e - s
  }
  return out
}

// ---- EXIF (TIFF) ----

interface Tiff {
  b: Uint8Array
  le: boolean
}
const u16 = (t: Tiff, o: number): number => (o + 2 > t.b.length ? -1 : t.le ? (t.b[o] as number) | ((t.b[o + 1] as number) << 8) : ((t.b[o] as number) << 8) | (t.b[o + 1] as number))
const u32 = (t: Tiff, o: number): number => {
  if (o + 4 > t.b.length) return -1
  const [a, b2, c, d] = [t.b[o] as number, t.b[o + 1] as number, t.b[o + 2] as number, t.b[o + 3] as number]
  return t.le ? (a | (b2 << 8) | (c << 16) | (d << 24)) >>> 0 : ((a << 24) | (b2 << 16) | (c << 8) | d) >>> 0
}

interface Entry {
  tag: number
  type: number
  count: number
  /** Offset of the value: inline (within the entry) when it fits in four bytes. */
  at: number
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }

function entries(t: Tiff, ifd: number): Entry[] {
  const n = u16(t, ifd)
  if (n < 0 || n > 500) return []
  const out: Entry[] = []
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12
    if (e + 12 > t.b.length) break
    const type = u16(t, e + 2)
    const count = u32(t, e + 4)
    const size = (TYPE_SIZE[type] ?? 0) * count
    out.push({ tag: u16(t, e), type, count, at: size <= 4 ? e + 8 : u32(t, e + 8) })
  }
  return out
}

function rational(t: Tiff, e: Entry, k: number): number | null {
  if ((e.type !== 5 && e.type !== 10) || k >= e.count) return null
  const o = e.at + k * 8
  let num = u32(t, o)
  let den = u32(t, o + 4)
  if (num < 0 || den < 0 || o + 8 > t.b.length) return null
  if (e.type === 10) {
    num = num | 0
    den = den | 0
  }
  return den === 0 ? null : num / den
}

function ascii(t: Tiff, e: Entry): string {
  if (e.type !== 2) return ''
  let s = ''
  for (let k = 0; k < e.count && e.at + k < t.b.length; k++) {
    const c = t.b[e.at + k] as number
    if (c === 0) break
    s += String.fromCharCode(c)
  }
  return s.trim()
}

function degrees(t: Tiff, e: Entry | undefined): number | null {
  if (e === undefined) return null
  const d = rational(t, e, 0)
  const m = e.count > 1 ? rational(t, e, 1) : 0
  const s = e.count > 2 ? rational(t, e, 2) : 0
  if (d === null || m === null || s === null) return null
  return d + m / 60 + s / 3600
}

function readExif(b: Uint8Array): { orientation: number; gps: FilePos | null } | null {
  if (b.length < 8) return null
  const le = b[0] === 0x49 && b[1] === 0x49
  if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) return null
  const t: Tiff = { b, le }
  if (u16(t, 2) !== 42) return null
  const ifd0 = entries(t, u32(t, 4))
  let orientation = 1
  const o = ifd0.find((e) => e.tag === 0x0112 && e.type === 3)
  if (o !== undefined) {
    const v = u16(t, o.at)
    if (v >= 1 && v <= 8) orientation = v
  }
  const ptr = ifd0.find((e) => e.tag === 0x8825)
  if (ptr === undefined) return { orientation, gps: null }
  const g = entries(t, u32(t, ptr.at))
  const tag = (n: number): Entry | undefined => g.find((e) => e.tag === n)
  const lat = degrees(t, tag(2))
  const lon = degrees(t, tag(4))
  if (lat === null || lon === null) return { orientation, gps: null }
  const latRef = tag(1)
  const lonRef = tag(3)
  const pos: FilePos = {
    lat: latRef !== undefined && ascii(t, latRef).toUpperCase() === 'S' ? -lat : lat,
    lon: lonRef !== undefined && ascii(t, lonRef).toUpperCase() === 'W' ? -lon : lon,
  }
  const err = tag(0x1f)
  const acc = err === undefined ? null : rational(t, err, 0)
  if (acc !== null && Number.isFinite(acc) && acc >= 0) pos.accuracyM = acc
  return { orientation, gps: pos }
}

// ---- the camera plugin's metadata ----

const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string' || v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** "51/1,30/1,1234/100" (Android's ExifInterface), "51.5" or 51.5, as degrees. */
function dms(v: unknown): number | null {
  const plain = num(v)
  if (plain !== null) return plain
  if (typeof v !== 'string') return null
  const parts = v.split(',').map((p) => {
    const [a, b2] = p.split('/')
    const x = num(a)
    const y = b2 === undefined ? 1 : num(b2)
    return x === null || y === null || y === 0 ? null : x / y
  })
  if (parts.length === 0 || parts.length > 3 || parts.some((p) => p === null)) return null
  const [d = 0, m = 0, s = 0] = parts as number[]
  return d + m / 60 + s / 3600
}

const signed = (deg: number | null, ref: unknown, neg: string): number | null =>
  deg === null ? null : typeof ref === 'string' && ref.trim().toUpperCase() === neg ? -Math.abs(deg) : deg

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * The position in the camera plugin's `metadata.exif`, or null. Typed as a string but a JSON object at run time on both
 * platforms (Android: ExifInterface's tags by name, GPSLatitude as "d/1,m/1,s/100" with GPSLatitudeRef; iPhone: the
 * image's EXIF dictionary with GPS under "GPS", Latitude in degrees with LatitudeRef), so either is read.
 */
export function gpsFromPluginExif(exif: unknown): FilePos | null {
  let o: unknown = exif
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o)
    } catch {
      return null
    }
  }
  if (!isObj(o)) return null
  const ios = isObj(o.GPS) ? o.GPS : isObj(o['{GPS}']) ? o['{GPS}'] : null
  let lat: number | null
  let lon: number | null
  let acc: number | null
  if (ios !== null) {
    lat = signed(num(ios.Latitude), ios.LatitudeRef, 'S')
    lon = signed(num(ios.Longitude), ios.LongitudeRef, 'W')
    acc = num(ios.HPositioningError)
  } else {
    lat = signed(dms(o.GPSLatitude), o.GPSLatitudeRef, 'S')
    lon = signed(dms(o.GPSLongitude), o.GPSLongitudeRef, 'W')
    acc = dms(o.GPSHPositioningError)
  }
  if (lat === null || lon === null) return null
  const pos: FilePos = { lat, lon }
  if (acc !== null && acc >= 0) pos.accuracyM = acc
  return pos
}
