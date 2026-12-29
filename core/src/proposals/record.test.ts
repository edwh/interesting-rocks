import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { sha256Hex } from '../reports/sha256'
import {
  CLOSED_LAYERS,
  OPEN_LAYERS,
  PLACE_AGREEMENT_VERSION,
  buildProposal,
  inMapBox,
  isAddedPlace,
  proposalIdOfPlace,
  proposalNameProblem,
  proposalNoteProblem,
  proposalPlaceId,
  proposalPos,
  proposalText,
  validateProposal,
} from './record'

interface Fixtures {
  nowMs: number
  agreementVersion: number
  base: Record<string, unknown>
  valid: { name: string; change?: Record<string, unknown>; record?: unknown; placeId: string; canonical: string; sha256: string }[]
  invalid: { name: string; change?: Record<string, unknown>; record?: unknown; status: number; error: string; field: string; reason: string }[]
}
const fx = readFixture<Fixtures>('places/proposals.json')
const layers = readFixture<{ open: string[]; closed: Record<string, string> }>('places/open-layers.json')

function apply(change: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = structuredClone(fx.base)
  for (const [k, v] of Object.entries(change ?? {})) {
    if (v === null) delete out[k]
    else out[k] = v
  }
  return out
}
const recordOf = (c: { change?: Record<string, unknown>; record?: unknown }): unknown => (c.record !== undefined ? c.record : apply(c.change))
/** Judged as the fixtures say: at their instant, by a server whose agreement in force is theirs. */
const AT = { nowMs: fx.nowMs, agreementVersion: fx.agreementVersion }

describe('proposal records against the shared fixtures (core/fixtures/places/proposals.json)', () => {
  it('CU-PLACE-01 every valid record is accepted, its canonical text and hash are the fixture\'s, its place id is ir- and its id; every invalid one gets its status, error, field and reason [REQ-23]', () => {
    // The fixtures are written for a server whose agreement in force is theirs; the app's own is that or a later one.
    expect(PLACE_AGREEMENT_VERSION).toBeGreaterThanOrEqual(fx.agreementVersion)
    expect(fx.valid.length).toBeGreaterThanOrEqual(7)
    expect(fx.invalid.length).toBeGreaterThanOrEqual(90)
    for (const c of fx.valid) {
      const r = validateProposal(recordOf(c), AT)
      expect(r.ok, `${c.name}: ${JSON.stringify(r)}`).toBe(true)
      if (!r.ok) continue
      const text = proposalText(r.record)
      expect(text, c.name).toBe(c.canonical)
      expect(sha256Hex(text), c.name).toBe(c.sha256)
      expect(proposalPlaceId(r.record.id), c.name).toBe(c.placeId)
      // the canonical text is a fixed point: read back and checked again, it is the same text
      const again = validateProposal(JSON.parse(text), AT)
      expect(again.ok && proposalText(again.record), c.name).toBe(text)
    }
    for (const c of fx.invalid) {
      const r = validateProposal(recordOf(c), AT)
      expect(r.ok, c.name).toBe(false)
      if (!r.ok) expect({ status: r.status, error: r.error, field: r.field, reason: r.reason }, c.name).toEqual({ status: c.status, error: c.error, field: c.field, reason: c.reason })
    }
  })

  it('CU-PLACE-01 the open layers are the shared fixture\'s, in its order; the closed ones are refused [REQ-23]', () => {
    expect(OPEN_LAYERS).toEqual(layers.open)
    expect(Object.keys(CLOSED_LAYERS).sort()).toEqual(Object.keys(layers.closed).sort())
    for (const key of Object.keys(CLOSED_LAYERS)) {
      const r = validateProposal({ ...fx.base, layer: key }, AT)
      expect(r, key).toMatchObject({ ok: false, field: 'layer', reason: 'layer_closed' })
    }
  })

  it('CU-PLACE-01 the builder makes the record from what the form knows (not sure, no fix, no data version) and refuses what the server would refuse [REQ-23]', () => {
    const base = fx.base as { id: string; note: string; client: { app: string; platform: 'android' } }
    const input = {
      id: base.id,
      layer: null,
      name: '  Harbour wall plaque ',
      note: base.note,
      pos: { lat: 54.123451, lon: -3.234559, method: 'map' as const },
      fix: null,
      day: '2026-12-08',
      nearby: [],
      dataVersion: '',
      agreement: { version: fx.agreementVersion, atMs: 1796727000000 },
      client: base.client,
    }
    const built = buildProposal(input, AT)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.record).toEqual({
      v: 1,
      id: base.id,
      name: 'Harbour wall plaque',
      note: base.note,
      pos: { lat: 54.12345, lon: -3.23456, method: 'map' },
      day: '2026-12-08',
      nearby: [],
      agreement: { version: 1, atMs: 1796727000000 },
      client: { app: '1.4.0', platform: 'android' },
    })
    expect(proposalText(built.record).startsWith('{"agreement":{"atMs":1796727000000,"version":1},"client":{"app":"1.4.0","platform":"android"},"day":"2026-12-08","id":')).toBe(true)
    expect(buildProposal({ ...input, layer: 'listed' }, AT)).toMatchObject({ ok: false, reason: 'layer_closed' })
    expect(buildProposal({ ...input, name: 'www.example.org' }, AT)).toMatchObject({ ok: false, field: 'name', reason: 'bad_format' })
    expect(buildProposal({ ...input, pos: { lat: 54.1, lon: -3.2, method: 'gps', accuracyM: 6 }, fix: { lat: 54.1, lon: -3.2, accuracyM: 6 } }, AT)).toMatchObject({ ok: false, field: 'fix', reason: 'part_not_allowed' })
    expect(buildProposal({ ...input, agreement: { version: 0, atMs: 1 } }, AT)).toMatchObject({ ok: false, error: 'agreement_outdated' })
  })

  it('CU-PLACE-01 the app builds under its own version of the rules, 3, which says the place goes out before it is checked (decision I-92): a record under it passes by default and one under older rules does not [REQ-23]', () => {
    expect(PLACE_AGREEMENT_VERSION).toBe(3)
    const under = (version: number) => ({ ...(fx.base as Record<string, unknown>), agreement: { version, atMs: 1796727000000 } })
    expect(validateProposal(under(3), { nowMs: fx.nowMs }).ok).toBe(true)
    for (const v of [1, 2]) expect(validateProposal(under(v), { nowMs: fx.nowMs })).toMatchObject({ ok: false, error: 'agreement_outdated' })
  })

  it('CU-PLACE-01 the form\'s own checks agree with the record\'s: name, note, the box and Use my position\'s 50 m [REQ-23]', () => {
    expect(proposalNameProblem(' Ty ')).toBeNull()
    expect(proposalNameProblem('T')).toBe('bad_length')
    expect(proposalNameProblem('1782')).toBe('bad_format')
    expect(proposalNameProblem('see me@home')).toBe('bad_format')
    expect(proposalNameProblem('WWW.stones')).toBe('bad_format')
    expect(proposalNameProblem('a\tb')).toBe('control_char')
    expect(proposalNoteProblem('Old stone.')).toBeNull()
    expect(proposalNoteProblem('Old stone')).toBe('bad_length')
    expect(proposalNoteProblem('a\nb\nc\nd\ne\nf\ng\nh\ni\nj')).toBe('too_many_lines')
    expect(inMapBox(61, -10.7)).toBe(true)
    expect(inMapBox(49.799996, 0)).toBe(true)
    expect(inMapBox(48.8566, 2.3522)).toBe(false)
    expect(proposalPos({ method: 'gps', lat: 54.1234567, lon: -3.2, accuracyM: 7.2 })).toEqual({ ok: true, pos: { lat: 54.12346, lon: -3.2, method: 'gps', accuracyM: 8 } })
    expect(proposalPos({ method: 'gps', lat: 54.1, lon: -3.2, accuracyM: 50 })).toMatchObject({ ok: true, pos: { accuracyM: 50 } })
    expect(proposalPos({ method: 'gps', lat: 54.1, lon: -3.2, accuracyM: 0.4 })).toMatchObject({ ok: true, pos: { accuracyM: 1 } })
    expect(proposalPos({ method: 'gps', lat: 54.1, lon: -3.2, accuracyM: 50.5 })).toEqual({ ok: false, why: 'rough' })
    expect(proposalPos({ method: 'gps', lat: 54.1, lon: -3.2, accuracyM: Number.NaN })).toEqual({ ok: false, why: 'rough' })
    expect(proposalPos({ method: 'map', lat: 48.8566, lon: 2.3522 })).toEqual({ ok: false, why: 'out_of_area' })
    expect(proposalPos({ method: 'map', lat: 54.1, lon: -3.2 })).toEqual({ ok: true, pos: { lat: 54.1, lon: -3.2, method: 'map' } })
  })

  it('CU-PLACE-01 the permanent id is ir- and the client id, 39 characters, and is read back only from such an id [REQ-23]', () => {
    const id = '01a2554f-7380-7b2c-8d3e-4f5a6b7c8d9e'
    expect(proposalPlaceId(id)).toBe(`ir-${id}`)
    expect(proposalPlaceId(id)).toHaveLength(39)
    expect(proposalIdOfPlace(`ir-${id}`)).toBe(id)
    expect(proposalIdOfPlace('plaques-1201')).toBeNull()
    expect(proposalIdOfPlace('ir-not-a-uuid')).toBeNull()
    expect(isAddedPlace(`ir-${id}`)).toBe(true)
    expect(isAddedPlace('artwork-88')).toBe(false)
  })
})
