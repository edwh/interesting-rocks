// The points file (data.md section 2): one 16-byte record per place, grouped by grid cell, so the map's
// clustering and the native alert engine never pull 120,000 rows through the database bridge.
// The data build imports this file directly (Node strips the types), so it uses only erasable syntax and
// imports with explicit .ts extensions. All integers are little-endian. A change to the layout needs a new
// formatVersion here and a new pointsFormat in the manifest.

// @ts-ignore TS5097: core/tsconfig.json does not set allowImportingTsExtensions, and Node needs the extension.
import { BOUNDS, STRIDE, cellOf, clampBox, colOf, coveringBox, rowOf, type Box } from '../geo/cell.ts'

export const POINTS_FORMAT = 1
export const HEADER_BYTES = 64
export const DIR_ENTRY_BYTES = 8
export const RECORD_BYTES = 16
export const POINTS_MAGIC = [0x49, 0x52, 0x50, 0x54] // "IRPT"

/** flags, bit 0: the place has at least one photo. */
export const FLAG_PHOTO = 1
/** flags, bit 1: `approx` is 1 (the pin is an estimate). */
export const FLAG_APPROX = 2
/** flags, bit 2: `approx` is stated, 0 or 1 (when clear it is not stated). */
export const FLAG_APPROX_STATED = 4

/** Earth radius of the distance in `within`; the Kotlin reader uses the same value. */
const EARTH_RADIUS_M = 6371000

/** The facts about one place that the map and the alert engine need. */
export interface PointRecord {
  /** The database row number. */
  n: number
  lat5: number
  lon5: number
  /** layers.idx */
  layer: number
  /** 0 open, 1 limited, 2 unknown, 3 gone */
  access: number
  /** 1 highlight, 2 the rest */
  tier: number
  photo: boolean
  /** 1 the pin is an estimate, 0 stated exact, null not stated */
  approx: 0 | 1 | null
}

export interface EncodeOptions {
  /** layers in the database */
  layerCount: number
  /** the SHA-256 content hash as 64 hex characters, or its first 16 bytes (or all 32) as bytes */
  contentHash: string | Uint8Array
}

export interface PointsHeader {
  formatVersion: number
  headerBytes: number
  recordCount: number
  cellCount: number
  dirOffset: number
  recOffset: number
  fileBytes: number
  originLat5: number
  originLon5: number
  cellLat5: number
  cellLon5: number
  stride: number
  layerCount: number
  /** the first 16 bytes of the content hash */
  contentHash16: Uint8Array
}

/** One record found by `within`, with its distance from the centre in metres. */
export interface PointHit {
  /** index into the file's records */
  index: number
  n: number
  lat5: number
  lon5: number
  layer: number
  access: number
  tier: number
  flags: number
  distM: number
}

/** Why a points file was refused. */
export type PointsErrorCode =
  | 'too-short'
  | 'magic'
  | 'format-version'
  | 'header-bytes'
  | 'dir-offset'
  | 'rec-offset'
  | 'file-bytes'
  | 'grid'
  | 'directory-order'
  | 'first-record'
  | 'cell-mismatch'
  | 'n-order'

export class PointsFormatError extends Error {
  code: PointsErrorCode
  constructor(code: PointsErrorCode, message: string) {
    super(`points file: ${message}`)
    this.name = 'PointsFormatError'
    this.code = code
  }
}

/** The flags byte for a record. */
export function flagsOf(photo: boolean, approx: 0 | 1 | null): number {
  return (photo ? FLAG_PHOTO : 0) | (approx === null ? 0 : FLAG_APPROX_STATED | (approx === 1 ? FLAG_APPROX : 0))
}

function hash16(hash: string | Uint8Array): Uint8Array {
  if (typeof hash === 'string') {
    if (!/^[0-9a-f]{32,}$/.test(hash) || hash.length % 2 !== 0) throw new Error('contentHash must be hex')
    const out = new Uint8Array(16)
    for (let i = 0; i < 16; i++) out[i] = parseInt(hash.slice(i * 2, i * 2 + 2), 16)
    return out
  }
  if (hash.length < 16) throw new Error('contentHash needs at least 16 bytes')
  return hash.slice(0, 16)
}

/**
 * Writes the file. Records may come in any order: they are sorted by (cell, n), as the format requires. A record
 * outside the data bounds, a repeated row number or a value that does not fit its byte is refused.
 */
export function encodePoints(records: readonly PointRecord[], opts: EncodeOptions): Uint8Array {
  const keyed = records.map((r) => {
    if (!Number.isInteger(r.lat5) || !Number.isInteger(r.lon5)) throw new Error(`n ${r.n}: position is not an integer`)
    if (r.lat5 < BOUNDS.la0 || r.lat5 > BOUNDS.la1 || r.lon5 < BOUNDS.lo0 || r.lon5 > BOUNDS.lo1) {
      throw new Error(`n ${r.n}: position ${r.lat5},${r.lon5} is outside the data bounds`)
    }
    if (!Number.isInteger(r.n) || r.n < 1 || r.n > 0xffffffff) throw new Error(`n ${r.n}: not a row number`)
    if (!Number.isInteger(r.layer) || r.layer < 0 || r.layer >= opts.layerCount || r.layer > 255) throw new Error(`n ${r.n}: layer ${r.layer}`)
    if (!Number.isInteger(r.access) || r.access < 0 || r.access > 3) throw new Error(`n ${r.n}: access ${r.access}`)
    if (r.tier !== 1 && r.tier !== 2) throw new Error(`n ${r.n}: tier ${r.tier}`)
    return { r, cell: cellOf(r.lat5, r.lon5) }
  })
  keyed.sort((a, b) => a.cell - b.cell || a.r.n - b.r.n)
  for (let i = 1; i < keyed.length; i++) {
    if ((keyed[i] as (typeof keyed)[number]).r.n === (keyed[i - 1] as (typeof keyed)[number]).r.n) throw new Error(`row number ${(keyed[i] as (typeof keyed)[number]).r.n} appears twice`)
  }

  const firsts: Array<[number, number]> = [] // [cellId, firstRecord]
  keyed.forEach((k, i) => {
    if (i === 0 || k.cell !== (keyed[i - 1] as (typeof keyed)[number]).cell) firsts.push([k.cell, i])
  })
  const cellCount = firsts.length
  const dirOffset = HEADER_BYTES
  const recOffset = dirOffset + DIR_ENTRY_BYTES * cellCount
  const fileBytes = recOffset + RECORD_BYTES * keyed.length
  const out = new Uint8Array(fileBytes)
  const v = new DataView(out.buffer)

  out.set(POINTS_MAGIC, 0)
  v.setUint16(4, POINTS_FORMAT, true)
  v.setUint16(6, HEADER_BYTES, true)
  v.setUint32(8, keyed.length, true)
  v.setUint32(12, cellCount, true)
  v.setUint32(16, dirOffset, true)
  v.setUint32(20, recOffset, true)
  v.setUint32(24, fileBytes, true)
  v.setInt32(28, 4900000, true)
  v.setInt32(32, -1100000, true)
  v.setUint16(36, 1000, true)
  v.setUint16(38, 2000, true)
  v.setUint32(40, STRIDE, true)
  v.setUint16(44, opts.layerCount, true)
  // 46..47 reserved, zero
  out.set(hash16(opts.contentHash), 48)

  firsts.forEach(([cell, first], j) => {
    v.setUint32(dirOffset + j * DIR_ENTRY_BYTES, cell, true)
    v.setUint32(dirOffset + j * DIR_ENTRY_BYTES + 4, first, true)
  })
  keyed.forEach(({ r }, i) => {
    const o = recOffset + i * RECORD_BYTES
    v.setInt32(o, r.lat5, true)
    v.setInt32(o + 4, r.lon5, true)
    v.setUint32(o + 8, r.n, true)
    v.setUint8(o + 12, r.layer)
    v.setUint8(o + 13, r.access)
    v.setUint8(o + 14, r.tier)
    v.setUint8(o + 15, flagsOf(r.photo, r.approx))
  })
  return out
}

/** Great-circle distance in metres between two positions given as integers of 1e-5 degree. */
export function distanceM5(lat5a: number, lon5a: number, lat5b: number, lon5b: number): number {
  const rad = Math.PI / 180
  const la = (lat5a / 1e5) * rad
  const lb = (lat5b / 1e5) * rad
  const h = Math.sin((lb - la) / 2) ** 2 + Math.cos(la) * Math.cos(lb) * Math.sin((((lon5b - lon5a) / 1e5) * rad) / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** A parsed, validated, read-only points file. Reading builds no object per record. */
export class PointsFile {
  readonly header: PointsHeader
  private readonly v: DataView

  private constructor(v: DataView, header: PointsHeader) {
    this.v = v
    this.header = header
  }

  get recordCount(): number {
    return this.header.recordCount
  }

  get cellCount(): number {
    return this.header.cellCount
  }

  /** Parses and validates (data.md 2.1). Throws PointsFormatError. */
  static parse(buffer: ArrayBuffer | Uint8Array): PointsFile {
    const v = buffer instanceof Uint8Array ? new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength) : new DataView(buffer)
    const length = v.byteLength
    if (length < HEADER_BYTES) throw new PointsFormatError('too-short', `${length} bytes is shorter than the header`)
    for (let i = 0; i < 4; i++) if (v.getUint8(i) !== POINTS_MAGIC[i]) throw new PointsFormatError('magic', 'not a points file')
    const h: PointsHeader = {
      formatVersion: v.getUint16(4, true),
      headerBytes: v.getUint16(6, true),
      recordCount: v.getUint32(8, true),
      cellCount: v.getUint32(12, true),
      dirOffset: v.getUint32(16, true),
      recOffset: v.getUint32(20, true),
      fileBytes: v.getUint32(24, true),
      originLat5: v.getInt32(28, true),
      originLon5: v.getInt32(32, true),
      cellLat5: v.getUint16(36, true),
      cellLon5: v.getUint16(38, true),
      stride: v.getUint32(40, true),
      layerCount: v.getUint16(44, true),
      contentHash16: new Uint8Array(16),
    }
    for (let i = 0; i < 16; i++) h.contentHash16[i] = v.getUint8(48 + i)
    if (h.formatVersion !== POINTS_FORMAT) throw new PointsFormatError('format-version', `format ${h.formatVersion} is not ${POINTS_FORMAT}`)
    if (h.headerBytes !== HEADER_BYTES) throw new PointsFormatError('header-bytes', `header of ${h.headerBytes} bytes`)
    if (h.dirOffset !== HEADER_BYTES) throw new PointsFormatError('dir-offset', `directory at ${h.dirOffset}`)
    if (h.recOffset !== HEADER_BYTES + DIR_ENTRY_BYTES * h.cellCount) throw new PointsFormatError('rec-offset', `records at ${h.recOffset}`)
    if (h.fileBytes !== length || h.fileBytes !== h.recOffset + RECORD_BYTES * h.recordCount) {
      throw new PointsFormatError('file-bytes', `file is ${length} bytes, header says ${h.fileBytes}, layout needs ${h.recOffset + RECORD_BYTES * h.recordCount}`)
    }
    if (h.originLat5 !== 4900000 || h.originLon5 !== -1100000 || h.cellLat5 !== 1000 || h.cellLon5 !== 2000 || h.stride !== STRIDE) {
      throw new PointsFormatError('grid', 'the grid is not the one this code was built with')
    }

    // directory strictly ascending, firstRecord ascending from 0 and below recordCount
    let prevCell = -1
    let prevFirst = -1
    for (let j = 0; j < h.cellCount; j++) {
      const cell = v.getUint32(h.dirOffset + j * DIR_ENTRY_BYTES, true)
      const first = v.getUint32(h.dirOffset + j * DIR_ENTRY_BYTES + 4, true)
      if (cell <= prevCell) throw new PointsFormatError('directory-order', `cell ${cell} does not follow ${prevCell}`)
      if ((j === 0 && first !== 0) || first <= prevFirst || first >= h.recordCount) {
        throw new PointsFormatError('first-record', `entry ${j} starts at record ${first}`)
      }
      prevCell = cell
      prevFirst = first
    }
    // every record is in its entry's cell, and n ascends inside a cell
    for (let j = 0; j < h.cellCount; j++) {
      const cell = v.getUint32(h.dirOffset + j * DIR_ENTRY_BYTES, true)
      const from = v.getUint32(h.dirOffset + j * DIR_ENTRY_BYTES + 4, true)
      const to = j + 1 < h.cellCount ? v.getUint32(h.dirOffset + (j + 1) * DIR_ENTRY_BYTES + 4, true) : h.recordCount
      let prevN = -1
      for (let i = from; i < to; i++) {
        const o = h.recOffset + i * RECORD_BYTES
        if (cellOf(v.getInt32(o, true), v.getInt32(o + 4, true)) !== cell) throw new PointsFormatError('cell-mismatch', `record ${i} is not in cell ${cell}`)
        const n = v.getUint32(o + 8, true)
        if (n <= prevN) throw new PointsFormatError('n-order', `record ${i}: row ${n} does not follow ${prevN} in cell ${cell}`)
        prevN = n
      }
    }
    return new PointsFile(v, h)
  }

  // ---- reading one record by index, with no object built ----
  private o(i: number): number {
    return this.header.recOffset + i * RECORD_BYTES
  }
  latAt(i: number): number {
    return this.v.getInt32(this.o(i), true)
  }
  lonAt(i: number): number {
    return this.v.getInt32(this.o(i) + 4, true)
  }
  nAt(i: number): number {
    return this.v.getUint32(this.o(i) + 8, true)
  }
  layerAt(i: number): number {
    return this.v.getUint8(this.o(i) + 12)
  }
  accessAt(i: number): number {
    return this.v.getUint8(this.o(i) + 13)
  }
  tierAt(i: number): number {
    return this.v.getUint8(this.o(i) + 14)
  }
  flagsAt(i: number): number {
    return this.v.getUint8(this.o(i) + 15)
  }

  /** One record as an object (for tests and one-off lookups; the loops below build none). */
  get(i: number): PointRecord {
    if (!Number.isInteger(i) || i < 0 || i >= this.header.recordCount) throw new RangeError(`record ${i}`)
    const f = this.flagsAt(i)
    return {
      n: this.nAt(i),
      lat5: this.latAt(i),
      lon5: this.lonAt(i),
      layer: this.layerAt(i),
      access: this.accessAt(i),
      tier: this.tierAt(i),
      photo: (f & FLAG_PHOTO) !== 0,
      approx: (f & FLAG_APPROX_STATED) === 0 ? null : (f & FLAG_APPROX) !== 0 ? 1 : 0,
    }
  }

  /** Calls `cb` for every record in file order with plain numbers. */
  forEach(cb: (n: number, lat5: number, lon5: number, layer: number, access: number, tier: number, flags: number) => void): void {
    const { v } = this
    const end = this.header.recOffset + this.header.recordCount * RECORD_BYTES
    for (let o = this.header.recOffset; o < end; o += RECORD_BYTES) {
      cb(v.getUint32(o + 8, true), v.getInt32(o, true), v.getInt32(o + 4, true), v.getUint8(o + 12), v.getUint8(o + 13), v.getUint8(o + 14), v.getUint8(o + 15))
    }
  }

  /** The cell ids of the directory, in order. */
  cellIdAt(entry: number): number {
    return this.v.getUint32(this.header.dirOffset + entry * DIR_ENTRY_BYTES, true)
  }

  private firstOf(entry: number): number {
    return entry >= this.header.cellCount ? this.header.recordCount : this.v.getUint32(this.header.dirOffset + entry * DIR_ENTRY_BYTES + 4, true)
  }

  /** The first directory entry whose cell id is at least `cell` (cellCount when there is none). */
  private lowerBound(cell: number): number {
    let lo = 0
    let hi = this.header.cellCount
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.cellIdAt(mid) < cell) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** Calls `cb(index)` for every record inside the box (inclusive), cell by cell, with no query limit on rows. */
  forEachInBox(box: Box, cb: (index: number) => void): void {
    const b = clampBox(box)
    if (b === null) return
    const c0 = colOf(b.lo0)
    const c1 = colOf(b.lo1)
    for (let r = rowOf(b.la0), r1 = rowOf(b.la1); r <= r1; r++) {
      const from = r * STRIDE + c0
      const to = r * STRIDE + c1
      for (let e = this.lowerBound(from); e < this.header.cellCount && this.cellIdAt(e) <= to; e++) {
        const end = this.firstOf(e + 1)
        for (let i = this.firstOf(e); i < end; i++) {
          const lat = this.latAt(i)
          const lon = this.lonAt(i)
          if (lat >= b.la0 && lat <= b.la1 && lon >= b.lo0 && lon <= b.lo1) cb(i)
        }
      }
    }
  }

  /** The row numbers `n` of the records inside the box, ascending. */
  rowsInBox(box: Box): number[] {
    const out: number[] = []
    this.forEachInBox(box, (i) => out.push(this.nAt(i)))
    return out.sort((a, b) => a - b)
  }

  /**
   * Every record within `radiusM` metres of a position, nearest first, ties by row number (data.md 2.4). Objects
   * are built only for the hits.
   */
  within(lat5: number, lon5: number, radiusM: number): PointHit[] {
    const box = coveringBox(lat5, lon5, radiusM)
    if (box === null) return []
    const hits: PointHit[] = []
    this.forEachInBox(box, (i) => {
      const la = this.latAt(i)
      const lo = this.lonAt(i)
      const d = distanceM5(lat5, lon5, la, lo)
      if (d <= radiusM) {
        hits.push({ index: i, n: this.nAt(i), lat5: la, lon5: lo, layer: this.layerAt(i), access: this.accessAt(i), tier: this.tierAt(i), flags: this.flagsAt(i), distM: d })
      }
    })
    return hits.sort((a, b) => a.distM - b.distM || a.n - b.n)
  }
}
