/// <reference types="node" />
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BOUNDS, cellOf } from '../geo/cell'
import {
  FLAG_APPROX,
  FLAG_APPROX_STATED,
  FLAG_PHOTO,
  HEADER_BYTES,
  PointsFile,
  PointsFormatError,
  RECORD_BYTES,
  encodePoints,
  flagsOf,
  type PointRecord,
  type PointsErrorCode,
} from './points'

// The 104-byte example of data.md 2.2, typed from the design (not produced by the encoder).
const EXAMPLE = Uint8Array.from(
  readFileSync(new URL('../../fixtures/places/points-example.hex', import.meta.url), 'utf8')
    .split(/\s+/)
    .filter(Boolean)
    .map((h) => parseInt(h, 16)),
)
const EXAMPLE_SHA256 = 'b44bf743653103bd4104faa11e25807e1c5c477fb6d9b87e2e217dadad82d465'
const HASH_A0 = Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i)

const exampleRecords: PointRecord[] = [
  { n: 1, lat5: 5150740, lon5: -12780, layer: 0, access: 0, tier: 1, photo: true, approx: null },
  { n: 2, lat5: 5150741, lon5: -12779, layer: 3, access: 2, tier: 2, photo: false, approx: 1 },
]

/** A small deterministic generator, so the random tests repeat. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A haversine written here, apart from the one in the reader. */
function haversine(la1: number, lo1: number, la2: number, lo2: number): number {
  const r = Math.PI / 180
  const a = Math.sin(((la2 - la1) / 1e5 / 2) * r) ** 2 + Math.cos((la1 / 1e5) * r) * Math.cos((la2 / 1e5) * r) * Math.sin(((lo2 - lo1) / 1e5 / 2) * r) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(a))
}

function randomRecords(count: number, seed: number): PointRecord[] {
  const rand = rng(seed)
  const out: PointRecord[] = []
  for (let i = 0; i < count; i++) {
    // two thirds of the places cluster in a town so that cells hold several, the rest are spread over the bounds
    const clustered = rand() < 0.66
    const lat5 = clustered ? 5150000 + Math.floor(rand() * 9000) : BOUNDS.la0 + Math.floor(rand() * (BOUNDS.la1 - BOUNDS.la0 + 1))
    const lon5 = clustered ? -20000 + Math.floor(rand() * 16000) : BOUNDS.lo0 + Math.floor(rand() * (BOUNDS.lo1 - BOUNDS.lo0 + 1))
    out.push({
      n: i + 1,
      lat5,
      lon5,
      layer: Math.floor(rand() * 18),
      access: Math.floor(rand() * 4),
      tier: rand() < 0.4 ? 1 : 2,
      photo: rand() < 0.3,
      approx: rand() < 0.5 ? null : rand() < 0.5 ? 1 : 0,
    })
  }
  return out
}

const opts = { layerCount: 18, contentHash: 'ab'.repeat(32) }

describe('points file', () => {
  it('CU-PTS-01 the example file is the 104 bytes of the design with the stated SHA-256 [REQ-03]', () => {
    expect(EXAMPLE.length).toBe(104)
    expect(createHash('sha256').update(EXAMPLE).digest('hex')).toBe(EXAMPLE_SHA256)
  })

  it('CU-PTS-02 the example parses to the stated header and records [REQ-03]', () => {
    const f = PointsFile.parse(EXAMPLE)
    expect(f.header).toMatchObject({
      formatVersion: 1,
      headerBytes: 64,
      recordCount: 2,
      cellCount: 1,
      dirOffset: 64,
      recOffset: 72,
      fileBytes: 104,
      originLat5: 4900000,
      originLon5: -1100000,
      cellLat5: 1000,
      cellLon5: 2000,
      stride: 2048,
      layerCount: 4,
    })
    expect(Array.from(f.header.contentHash16)).toEqual(Array.from(HASH_A0))
    expect(f.cellIdAt(0)).toBe(512543)
    expect(f.get(0)).toEqual(exampleRecords[0])
    expect(f.get(1)).toEqual(exampleRecords[1])
    expect(f.flagsAt(1)).toBe(6)
  })

  it('CU-PTS-03 the encoder reproduces the example byte for byte [REQ-03]', () => {
    const bytes = encodePoints(exampleRecords, { layerCount: 4, contentHash: HASH_A0 })
    expect(Array.from(bytes)).toEqual(Array.from(EXAMPLE))
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(EXAMPLE_SHA256)
  })

  it('CU-PTS-04 the encoder sorts by cell then row number and reads back whatever order it was given [REQ-03]', () => {
    const recs = randomRecords(500, 4)
    const shuffled = [...recs].reverse()
    const a = encodePoints(recs, opts)
    const b = encodePoints(shuffled, opts)
    expect(Array.from(b)).toEqual(Array.from(a))
    const f = PointsFile.parse(a)
    expect(f.recordCount).toBe(500)
    const seen: number[] = []
    f.forEach((n) => seen.push(n))
    expect(seen.slice().sort((x, y) => x - y)).toEqual(recs.map((r) => r.n))
    // sorted by (cell, n)
    for (let i = 1; i < 500; i++) {
      const p = f.get(i - 1)
      const q = f.get(i)
      const key = (r: PointRecord) => cellOf(r.lat5, r.lon5) * 4294967296 + r.n
      expect(key(q)).toBeGreaterThan(key(p))
    }
  })

  it('CU-PTS-05 flags carry photo, approx and whether approx is stated, and unused bits stay zero [REQ-03]', () => {
    expect(flagsOf(false, null)).toBe(0)
    expect(flagsOf(true, null)).toBe(FLAG_PHOTO)
    expect(flagsOf(false, 0)).toBe(FLAG_APPROX_STATED)
    expect(flagsOf(false, 1)).toBe(FLAG_APPROX_STATED | FLAG_APPROX)
    const bytes = encodePoints(randomRecords(200, 5), opts)
    const f = PointsFile.parse(bytes)
    for (let i = 0; i < 200; i++) expect(f.flagsAt(i) & 0xf8).toBe(0)
    expect(bytes[46]).toBe(0)
    expect(bytes[47]).toBe(0)
  })

  it('CU-PTS-06 the content hash is stored as its first 16 bytes whether given as hex or bytes [REQ-15]', () => {
    const full = createHash('sha256').update('x').digest()
    const hex = full.toString('hex')
    const a = PointsFile.parse(encodePoints(exampleRecords, { layerCount: 4, contentHash: hex }))
    const b = PointsFile.parse(encodePoints(exampleRecords, { layerCount: 4, contentHash: new Uint8Array(full) }))
    expect(Array.from(a.header.contentHash16)).toEqual(Array.from(full.subarray(0, 16)))
    expect(Array.from(b.header.contentHash16)).toEqual(Array.from(full.subarray(0, 16)))
  })

  it('CU-PTS-07 the encoder refuses a position outside the bounds, a repeated row, and values that do not fit [REQ-03]', () => {
    const r = exampleRecords[0] as PointRecord
    const enc = (x: PointRecord[]) => () => encodePoints(x, { layerCount: 4, contentHash: HASH_A0 })
    expect(enc([{ ...r, lat5: 4979999 }])).toThrow(/outside the data bounds/)
    expect(enc([{ ...r, lon5: 200001 }])).toThrow(/outside the data bounds/)
    expect(enc([r, { ...r, lat5: 5150000 }])).toThrow(/appears twice/)
    expect(enc([{ ...r, layer: 4 }])).toThrow(/layer/)
    expect(enc([{ ...r, access: 4 }])).toThrow(/access/)
    expect(enc([{ ...r, tier: 3 }])).toThrow(/tier/)
    expect(enc([{ ...r, n: 0 }])).toThrow(/row number/)
    expect(enc([{ ...r, lat5: 5150740.5 }])).toThrow(/integer/)
  })
})

describe('points file validation', () => {
  // three cells, several records in the middle one
  const base = encodePoints(
    [
      { n: 1, lat5: 5000000, lon5: 0, layer: 0, access: 0, tier: 1, photo: false, approx: null },
      { n: 2, lat5: 5100000, lon5: -10, layer: 1, access: 0, tier: 1, photo: false, approx: null },
      { n: 3, lat5: 5100001, lon5: -11, layer: 1, access: 0, tier: 2, photo: false, approx: null },
      { n: 4, lat5: 5200000, lon5: 100, layer: 2, access: 1, tier: 2, photo: true, approx: 0 },
    ],
    { layerCount: 3, contentHash: HASH_A0 },
  )

  function mutate(f: (v: DataView) => void, length?: number): Uint8Array {
    const copy = new Uint8Array(length === undefined ? base : base.subarray(0, length))
    f(new DataView(copy.buffer))
    return copy
  }

  function code(bytes: Uint8Array): PointsErrorCode | 'ok' {
    try {
      PointsFile.parse(bytes)
      return 'ok'
    } catch (e) {
      if (e instanceof PointsFormatError) return e.code
      throw e
    }
  }

  const recAt = (v: DataView, i: number) => v.getUint32(20, true) + i * RECORD_BYTES

  it('CU-PTS-08 the unchanged file is accepted [REQ-03]', () => {
    expect(code(base)).toBe('ok')
  })

  it('CU-PTS-09 a file shorter than its header, with a wrong magic or an unknown version is refused [REQ-03]', () => {
    expect(code(base.subarray(0, 63))).toBe('too-short')
    expect(code(mutate((v) => v.setUint8(0, 0x4a)))).toBe('magic')
    expect(code(mutate((v) => v.setUint16(4, 2, true)))).toBe('format-version')
  })

  it('CU-PTS-10 a wrong header size, directory offset or record offset is refused [REQ-03]', () => {
    expect(code(mutate((v) => v.setUint16(6, 65, true)))).toBe('header-bytes')
    expect(code(mutate((v) => v.setUint32(16, 72, true)))).toBe('dir-offset')
    expect(code(mutate((v) => v.setUint32(20, v.getUint32(20, true) + 8, true)))).toBe('rec-offset')
  })

  it('CU-PTS-11 a file whose length differs from the header or the layout is refused [REQ-03]', () => {
    expect(code(base.subarray(0, base.length - 1))).toBe('file-bytes')
    expect(code(mutate((v) => v.setUint32(24, base.length + 1, true)))).toBe('file-bytes')
    expect(code(mutate((v) => v.setUint32(8, 5, true)))).toBe('file-bytes')
    const longer = new Uint8Array(base.length + 16)
    longer.set(base)
    expect(code(longer)).toBe('file-bytes')
  })

  it('CU-PTS-12 a grid that is not the one the code knows is refused [REQ-03]', () => {
    expect(code(mutate((v) => v.setUint16(38, 1000, true)))).toBe('grid')
    expect(code(mutate((v) => v.setUint32(40, 1024, true)))).toBe('grid')
    expect(code(mutate((v) => v.setInt32(28, 4800000, true)))).toBe('grid')
  })

  it('CU-PTS-13 a directory that is not strictly ascending is refused [REQ-03]', () => {
    expect(code(mutate((v) => v.setUint32(64 + 8, v.getUint32(64, true), true)))).toBe('directory-order')
    expect(code(mutate((v) => v.setUint32(64 + 8, v.getUint32(64, true) - 1, true)))).toBe('directory-order')
  })

  it('CU-PTS-14 a first entry that does not start at record 0, or entries that do not ascend or pass the end, are refused [REQ-03]', () => {
    expect(code(mutate((v) => v.setUint32(64 + 4, 1, true)))).toBe('first-record')
    expect(code(mutate((v) => v.setUint32(64 + 8 + 4, 0, true)))).toBe('first-record')
    expect(code(mutate((v) => v.setUint32(64 + 16 + 4, 4, true)))).toBe('first-record')
  })

  it('CU-PTS-15 a record outside its entry cell is refused [REQ-03]', () => {
    expect(code(mutate((v) => v.setInt32(recAt(v, 0), 5300000, true)))).toBe('cell-mismatch')
    expect(code(mutate((v) => v.setInt32(recAt(v, 2) + 4, 5000, true)))).toBe('cell-mismatch')
  })

  it('CU-PTS-16 row numbers that do not ascend inside a cell are refused [REQ-03]', () => {
    expect(code(mutate((v) => v.setUint32(recAt(v, 2) + 8, 2, true)))).toBe('n-order')
    expect(code(mutate((v) => v.setUint32(recAt(v, 2) + 8, 1, true)))).toBe('n-order')
  })

  it('CU-PTS-17 an empty file of zero places is valid and answers every query with nothing [REQ-03]', () => {
    const f = PointsFile.parse(encodePoints([], { layerCount: 1, contentHash: HASH_A0 }))
    expect(f.recordCount).toBe(0)
    expect(f.within(5150740, -12780, 5000)).toEqual([])
    expect(f.rowsInBox({ la0: 5000000, la1: 5200000, lo0: -100000, lo1: 100000 })).toEqual([])
    expect(HEADER_BYTES).toBe(64)
  })

  it('CU-PTS-18 a buffer that is a view into a larger one parses the same [REQ-03]', () => {
    const big = new Uint8Array(base.length + 100)
    big.set(base, 37)
    const f = PointsFile.parse(big.subarray(37, 37 + base.length))
    expect(f.get(3).n).toBe(4)
  })
})

describe('points file queries', () => {
  const recs = randomRecords(4000, 17)
  const file = PointsFile.parse(encodePoints(recs, opts))

  it('CU-PTS-19 random radius queries equal a linear scan, nearest first with ties by row number [REQ-06][REQ-12]', () => {
    const rand = rng(99)
    let nonEmpty = 0
    for (let q = 0; q < 300; q++) {
      const centre = recs[Math.floor(rand() * recs.length)] as PointRecord
      const lat5 = centre.lat5 + Math.floor(rand() * 400) - 200
      const lon5 = centre.lon5 + Math.floor(rand() * 400) - 200
      const radius = [50, 150, 400, 1500, 6000, 40000][Math.floor(rand() * 6)] as number
      const want = recs
        .map((r) => ({ n: r.n, d: haversine(lat5, lon5, r.lat5, r.lon5) }))
        .filter((x) => x.d <= radius)
        .sort((a, b) => a.d - b.d || a.n - b.n)
      const got = file.within(lat5, lon5, radius)
      expect(got.map((h) => h.n), `query ${q}`).toEqual(want.map((x) => x.n))
      if (got.length) nonEmpty++
      for (const h of got) {
        const r = recs[h.n - 1] as PointRecord
        expect([h.lat5, h.lon5, h.layer, h.access, h.tier]).toEqual([r.lat5, r.lon5, r.layer, r.access, r.tier])
        expect(h.distM).toBeCloseTo(haversine(lat5, lon5, r.lat5, r.lon5), 6)
      }
    }
    expect(nonEmpty).toBeGreaterThan(100)
  })

  it('CU-PTS-20 random box queries equal a linear scan, including boxes beyond the bounds and on cell borders [REQ-03]', () => {
    const rand = rng(7)
    const boxes = [
      { la0: 4000000, la1: 7000000, lo0: -2000000, lo1: 1000000 }, // everything
      { la0: 5100000, la1: 5100999, lo0: -2000, lo1: 1999 }, // exactly cell edges
      { la0: 5100000, la1: 5100000, lo0: 0, lo1: 0 },
    ]
    for (let q = 0; q < 200; q++) {
      const la0 = 5140000 + Math.floor(rand() * 20000)
      const lo0 = -30000 + Math.floor(rand() * 30000)
      boxes.push({ la0, la1: la0 + Math.floor(rand() * 12000), lo0, lo1: lo0 + Math.floor(rand() * 12000) })
    }
    for (const b of boxes) {
      const want = recs.filter((r) => r.lat5 >= b.la0 && r.lat5 <= b.la1 && r.lon5 >= b.lo0 && r.lon5 <= b.lo1).map((r) => r.n)
      expect(file.rowsInBox(b), JSON.stringify(b)).toEqual(want)
    }
  })

  it('CU-PTS-21 a radius query touching no cell, or centred outside the bounds, answers with nothing [REQ-12]', () => {
    expect(file.within(4000000, 0, 1000)).toEqual([])
    expect(file.within(6500000, 0, 1000)).toEqual([])
  })

  it('CU-PTS-22 forEach visits every record once with plain numbers [REQ-03]', () => {
    let count = 0
    let sumN = 0
    file.forEach((n, lat5, lon5, layer, access, tier, flags) => {
      count++
      sumN += n
      expect(typeof lat5 + typeof lon5 + typeof layer + typeof access + typeof tier + typeof flags).toBe('number'.repeat(6))
    })
    expect(count).toBe(4000)
    expect(sumN).toBe((4000 * 4001) / 2)
  })
})

describe('points file golden queries', () => {
  // The points file of fixture v1 and the answers to its queries, made by scripts/app/lib/make-points-queries.mjs from a
  // linear scan; the Kotlin reader runs the same two files.
  const hex = (name: string) =>
    Uint8Array.from(
      readFileSync(new URL(`../../fixtures/places/${name}`, import.meta.url), 'utf8')
        .split(/\s+/)
        .filter(Boolean)
        .map((h) => parseInt(h, 16)),
    )
  const queries = JSON.parse(readFileSync(new URL('../../fixtures/places/points-queries.json', import.meta.url), 'utf8')) as {
    radiusQueries: Array<{ name: string; lat5: number; lon5: number; radiusM: number; expect: number[] }>
    boxQueries: Array<{ name: string; box: { la0: number; la1: number; lo0: number; lo1: number }; expect: number[] }>
  }
  const file = PointsFile.parse(hex('v1/points.hex'))

  it('CU-PTS-23 the fixture file parses and holds the 267 places of fixture v1 [REQ-15]', () => {
    expect(file.recordCount).toBe(267)
    expect(file.header.layerCount).toBe(18)
  })

  it('CU-PTS-24 the 12 radius queries return the stated row numbers, nearest first [REQ-06][REQ-12]', () => {
    expect(queries.radiusQueries).toHaveLength(12)
    for (const q of queries.radiusQueries) {
      expect(file.within(q.lat5, q.lon5, q.radiusM).map((h) => h.n), q.name).toEqual(q.expect)
    }
    // at least one query returns nothing, one returns many, one has ties on a single point
    const sizes = queries.radiusQueries.map((q) => q.expect.length)
    expect(Math.min(...sizes)).toBe(0)
    expect(Math.max(...sizes)).toBeGreaterThan(20)
  })

  it('CU-PTS-25 the 6 box queries return the stated row numbers [REQ-03]', () => {
    expect(queries.boxQueries).toHaveLength(6)
    for (const q of queries.boxQueries) expect(file.rowsInBox(q.box), q.name).toEqual(q.expect)
  })

  it('CU-PTS-26 places on one identical point come back in row order and at distance 0 [REQ-12]', () => {
    const q = queries.radiusQueries.find((x) => x.name.startsWith('six places'))
    const hits = file.within((q as (typeof queries.radiusQueries)[number]).lat5, (q as (typeof queries.radiusQueries)[number]).lon5, 10)
    expect(hits).toHaveLength(6)
    expect(hits.every((h) => h.distM === 0)).toBe(true)
    expect(hits.map((h) => h.n)).toEqual([...hits.map((h) => h.n)].sort((a, b) => a - b))
  })
})
