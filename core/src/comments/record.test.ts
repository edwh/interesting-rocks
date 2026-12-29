import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { sha256Hex } from '../reports/sha256'
import {
  COMMENT_AGREEMENT_OLDEST, COMMENT_AGREEMENT_VERSION,
  COMMENT_LICENCE,
  buildCommentRecord,
  commentCharsLeft,
  commentText,
  commentTextProblem,
  hasCommentControl,
  validateCommentRecord,
} from './record'

interface Fixtures {
  nowMs: number
  agreementVersion: number
  agreementOldest: number
  base: Record<string, unknown>
  valid: { name: string; change?: Record<string, unknown>; record?: unknown; canonical: string; sha256: string; flags: string[] }[]
  invalid: { name: string; change?: Record<string, unknown>; record?: unknown; status: number; error: string; field: string; reason: string }[]
}
const fx = readFixture<Fixtures>('comments/records.json')

function apply(change: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = structuredClone(fx.base)
  for (const [k, v] of Object.entries(change ?? {})) {
    if (v === null) delete out[k]
    else out[k] = v
  }
  return out
}
const recordOf = (c: { change?: Record<string, unknown>; record?: unknown }): unknown => (c.record !== undefined ? c.record : apply(c.change))

describe('comment records against the shared fixtures (core/fixtures/comments/records.json)', () => {
  it('CU-COMMENT-01 every valid record is accepted, its canonical text and hash are the fixture\'s; every invalid one gets its status, error, field and reason [REQ-22]', () => {
    expect(fx.agreementVersion).toBe(COMMENT_AGREEMENT_VERSION)
    expect(fx.agreementOldest).toBe(COMMENT_AGREEMENT_OLDEST)
    expect(fx.valid.length).toBeGreaterThanOrEqual(9)
    expect(fx.invalid.length).toBeGreaterThanOrEqual(73)
    for (const c of fx.valid) {
      const r = validateCommentRecord(recordOf(c), { nowMs: fx.nowMs })
      expect(r.ok, `${c.name}: ${JSON.stringify(r)}`).toBe(true)
      if (!r.ok) continue
      const text = commentText(r.record)
      expect(text, c.name).toBe(c.canonical)
      expect(sha256Hex(text), c.name).toBe(c.sha256)
      // the canonical text is a fixed point: read back and checked again, it is the same text
      const again = validateCommentRecord(JSON.parse(text), { nowMs: fx.nowMs })
      expect(again.ok && commentText(again.record), c.name).toBe(text)
    }
    for (const c of fx.invalid) {
      const r = validateCommentRecord(recordOf(c), { nowMs: fx.nowMs })
      expect(r.ok, c.name).toBe(false)
      if (!r.ok) expect({ status: r.status, error: r.error, field: r.field, reason: r.reason }, c.name).toEqual({ status: c.status, error: c.error, field: c.field, reason: c.reason })
    }
  })

  it('CU-COMMENT-01 the builder makes the record from what the form knows, adds the licence, and refuses what the server would refuse [REQ-22][REQ-13]', () => {
    const base = fx.base as { id: string; place: { id: string; layer: string; name: string; pos: [number, number] } }
    const input = {
      id: base.id,
      place: { ...base.place, pos: [54.451234, -2.998714] as [number, number] },
      day: '2026-12-08',
      text: '  Worth the climb.\n\nBring a flask. ',
      credit: ' Jo Bloggs ',
      agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: 1796727000000 },
    }
    const built = buildCommentRecord(input, { nowMs: fx.nowMs })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.record).toEqual({
      v: 1,
      id: base.id,
      place: { id: 'goldsworthy-12', layer: 'goldsworthy', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] },
      day: '2026-12-08',
      text: 'Worth the climb.\n\nBring a flask.',
      credit: 'Jo Bloggs',
      licence: COMMENT_LICENCE,
      agreement: { version: 2, atMs: 1796727000000 },
    })
    expect(commentText(built.record).startsWith('{"agreement":{"atMs":1796727000000,"version":2},"credit":"Jo Bloggs","day":"2026-12-08","id":')).toBe(true)
    expect(buildCommentRecord({ ...input, text: '!' }, { nowMs: fx.nowMs })).toMatchObject({ ok: false, field: 'text', reason: 'bad_length' })
    expect(buildCommentRecord({ ...input, credit: 'me@example.org' }, { nowMs: fx.nowMs })).toMatchObject({ ok: false, field: 'credit', reason: 'bad_format' })
    expect(buildCommentRecord({ ...input, agreement: { version: 0, atMs: 1 } }, { nowMs: fx.nowMs })).toMatchObject({ ok: false, status: 422, error: 'agreement_outdated' })
  })

  it('CU-COMMENT-01 the form\'s own checks agree with the record\'s: length, a letter or digit, control and invisible characters, line feeds; the counter [REQ-22]', () => {
    expect(commentTextProblem(' Ok ')).toBeNull()
    expect(commentTextProblem('12')).toBeNull()
    expect(commentTextProblem('a')).toBe('bad_length')
    expect(commentTextProblem('   \n ')).toBe('bad_length')
    expect(commentTextProblem('x'.repeat(501))).toBe('bad_length')
    expect(commentTextProblem('😀'.repeat(500))).toBe('bad_format') // 500 code points, no letter
    expect(commentTextProblem('?!')).toBe('bad_format')
    expect(commentTextProblem('a\tb')).toBe('control_char')
    expect(commentTextProblem('abc‮def')).toBe('control_char')
    expect(commentTextProblem('abc​def')).toBe('control_char')
    expect(commentTextProblem('family 👨‍👩‍👧')).toBeNull()
    expect(commentTextProblem('a\nb\nc\nd\ne\nf\ng\nh\ni')).toBeNull()
    expect(commentTextProblem('a\nb\nc\nd\ne\nf\ng\nh\ni\nj')).toBe('too_many_lines')
    expect(hasCommentControl('line\nfeed')).toBe(false)
    expect(hasCommentControl('﻿bom')).toBe(true)
    expect(commentCharsLeft('  abc  ')).toBe(497)
    expect(commentCharsLeft('😀'.repeat(501))).toBe(-1)
  })
})
