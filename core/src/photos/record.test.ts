import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { sha256Hex, sha256HexOfBytes } from '../reports/sha256'
import { PHOTO_AGREEMENT_OLDEST, PHOTO_AGREEMENT_VERSION, PHOTO_LICENCE, PHOTO_MAX_BYTES, buildPhotoRecord, photoRecordText, validatePhotoRecord } from './record'

interface Fixtures {
  nowMs: number
  agreementVersion: number
  agreementOldest: number
  base: Record<string, unknown>
  valid: { name: string; change: Record<string, unknown>; normalised: Record<string, unknown> }[]
  invalid: { name: string; change?: Record<string, unknown>; record?: unknown; status: number; error: string; field: string; reason: string }[]
}
const fx = readFixture<Fixtures>('photos/records.json')

function apply(change: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = structuredClone(fx.base)
  for (const [k, v] of Object.entries(change ?? {})) {
    if (v === null) delete out[k]
    else out[k] = v
  }
  return out
}

describe('photo records against the shared fixtures (core/fixtures/photos/records.json)', () => {
  it('CU-PHOTO-01 every valid record is accepted and normalised as the fixture says, every invalid one gets its status, error, field and reason; the builder agrees [REQ-22]', () => {
    expect(fx.agreementVersion).toBe(PHOTO_AGREEMENT_VERSION)
    expect(fx.agreementOldest).toBe(PHOTO_AGREEMENT_OLDEST)
    expect(fx.valid.length).toBeGreaterThanOrEqual(5)
    expect(fx.invalid.length).toBeGreaterThanOrEqual(40)
    for (const c of fx.valid) {
      const r = validatePhotoRecord(apply(c.change), { nowMs: fx.nowMs })
      expect(r.ok, `${c.name}: ${JSON.stringify(r)}`).toBe(true)
      if (r.ok) expect(r.record, c.name).toEqual(c.normalised)
    }
    for (const c of fx.invalid) {
      const r = validatePhotoRecord(c.record !== undefined ? c.record : apply(c.change), { nowMs: fx.nowMs })
      expect(r.ok, c.name).toBe(false)
      if (!r.ok) expect({ status: r.status, error: r.error, field: r.field, reason: r.reason }, c.name).toEqual({ status: c.status, error: c.error, field: c.field, reason: c.reason })
    }
  })

  it('CU-PHOTO-01 the builder makes a record from what the phone knows and refuses what the server would refuse; the text sent is stable [REQ-22]', () => {
    const base = fx.base as { id: string; report: string; place: { id: string; layer: string; name: string; pos: [number, number] }; credit: string }
    const built = buildPhotoRecord(
      {
        id: base.id,
        place: base.place,
        report: base.report,
        takenDay: '2026-12-08',
        source: 'library',
        pos: null,
        credit: '  Jo Bloggs ',
        agreement: { version: PHOTO_AGREEMENT_VERSION, atMs: 1796727000000 },
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        bytes: 2048,
      },
      { nowMs: fx.nowMs },
    )
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.record).toMatchObject({ v: 1, licence: PHOTO_LICENCE, credit: 'Jo Bloggs', source: 'library', bytes: 2048 })
    expect('pos' in built.record).toBe(false)
    // keys in code-point order, no spaces: the same record always gives the same text
    const text = photoRecordText(built.record)
    expect(text.startsWith('{"agreement":{"atMs":1796727000000,"version":2},"bytes":2048,"credit":"Jo Bloggs"')).toBe(true)
    expect(photoRecordText(JSON.parse(text))).toBe(text)
    const tooBig = buildPhotoRecord({ ...built.record, pos: null, sha256: built.record.sha256, bytes: PHOTO_MAX_BYTES + 1 }, { nowMs: fx.nowMs })
    expect(tooBig).toMatchObject({ ok: false, field: 'bytes', reason: 'out_of_range' })
    const oldTerms = buildPhotoRecord({ ...built.record, pos: null, agreement: { version: 0, atMs: 1 } }, { nowMs: fx.nowMs })
    expect(oldTerms).toMatchObject({ ok: false, error: 'agreement_outdated' })
  })

  it('CU-PHOTO-01 the SHA-256 of a file is that of its bytes, the same as of the same bytes as text [REQ-22]', () => {
    expect(sha256HexOfBytes(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    const text = 'The quick brown fox jumps over the lazy dog'
    expect(sha256HexOfBytes(new TextEncoder().encode(text))).toBe(sha256Hex(text))
    // across block boundaries: 55, 56, 64 and 1000 bytes
    for (const n of [55, 56, 64, 1000]) expect(sha256HexOfBytes(new TextEncoder().encode('a'.repeat(n))), String(n)).toBe(sha256Hex('a'.repeat(n)))
    const jpegStart = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    expect(sha256HexOfBytes(jpegStart)).toMatch(/^[0-9a-f]{64}$/)
  })
})
