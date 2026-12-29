// The comment record (comments.md sections 2.5, 4.2 and 4.5, the body of E45 POST /v1/comments): what the phone sends for
// a comment the person writes on a place, built and checked here by the same rules as the Go server
// (core/fixtures/comments/records.json, CU-COMMENT-01). The first failure, in the order the fixture's `about` states (v, id,
// place, day, text, credit, licence, agreement; field by field, each field's type before its value), is the answer. On
// success the record comes back normalised: known fields only, the text, the credit and the place's name in NFC and
// trimmed, the place's position at 5 decimals. commentText gives its canonical text (keys sorted, no spaces), whose SHA-256
// is the server's idempotency hash. Nothing here logs anything: the text is the person's own words.

import type { LatLon5 } from '../api/types'
import { creditProblem } from '../photos/credit'
import { PLACE_ID } from '../places/id'
import { canonicalise } from '../reports/canonical'
import { dayNumber, utcDayNumber } from '../reports/days'
import { cleanText, codePointLength, countLineFeeds, hasControlChar, round5 } from '../reports/text'
import { BOX, EARLIEST_ID_MS } from '../reports/validate'

/** The version of the rules for comments this app shows (the server's COMMENT_AGREEMENT). A record under another is refused. */
export const COMMENT_AGREEMENT_VERSION = 2
/**
 * The oldest version the server still takes (its COMMENT_AGREEMENT_MIN). Under version 1 a comment waits until it is checked;
 * from version 2 it is shown at once and checked afterwards (decision I-92), so the version a record carries is kept with it.
 */
export const COMMENT_AGREEMENT_OLDEST = 1
/** The licence every comment is sent under (decision I-48). */
export const COMMENT_LICENCE = 'CC-BY-SA-4.0'
/** The text's limits (comments.md 1 and 4.5), in code points after trimming. */
export const COMMENT_TEXT_MIN = 2
export const COMMENT_TEXT_MAX = 500
export const COMMENT_MAX_LINE_FEEDS = 8
/** The day written goes back at most this many days (as a report's day). */
export const COMMENT_DAY_MAX_AGE_DAYS = 400

export interface CommentRecord {
  v: 1
  /** The client id (UUIDv7): the idempotency key. */
  id: string
  place: { id: string; layer: string; name: string; pos: LatLon5 }
  /** The day written, on the phone. */
  day: string
  text: string
  /** The name it is credited with, frozen for this comment. */
  credit: string
  licence: typeof COMMENT_LICENCE
  agreement: { version: number; atMs: number }
}

export type CommentReason =
  | 'missing'
  | 'wrong_type'
  | 'bad_value'
  | 'bad_format'
  | 'bad_length'
  | 'out_of_range'
  | 'too_old'
  | 'in_future'
  | 'too_many_lines'
  | 'control_char'
export type CommentError = 'bad_request' | 'invalid' | 'agreement_outdated'
export type CommentValidation =
  | { ok: true; record: CommentRecord }
  | { ok: false; status: 400 | 422; error: CommentError; field: string; reason: CommentReason }

const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const LAYER_KEY = /^[a-z0-9-]{1,32}$/
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u
const DAY_MS = 86400000

/**
 * The characters a comment's text may not hold besides the controls (reports.HasControl(text, true) on the server, comments.md
 * 4.5): the Arabic letter mark, the zero-width space, the direction marks, embeddings and overrides, the line and paragraph
 * separators, the word joiner, the isolates and the byte-order mark. They could reverse or hide the comments drawn after it.
 * The joiners U+200C and U+200D stay: emoji sequences and some scripts need them.
 */
const INVISIBLE = new Set([0x061c, 0x200b, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2028, 0x2029, 0x2060, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff])

/** True when the text holds a control character other than the line feed, or a direction-changing or invisible one. */
export function hasCommentControl(s: string): boolean {
  if (hasControlChar(s, true)) return true
  for (let i = 0; i < s.length; i++) if (INVISIBLE.has(s.charCodeAt(i))) return true
  return false
}

/**
 * The problem with a typed comment, in the server's order (comments.md 4.5), or null when it may be sent: under 2 or over 500
 * code points (`bad_length`), no letter or digit (`bad_format`; the form says `comment_add.short` for both of the first two
 * when it is too short), a control or invisible character (`control_char`), more than 8 line feeds (`too_many_lines`).
 */
export function commentTextProblem(raw: string): 'bad_length' | 'bad_format' | 'control_char' | 'too_many_lines' | null {
  const text = cleanText(raw)
  const n = codePointLength(text)
  if (n < COMMENT_TEXT_MIN || n > COMMENT_TEXT_MAX) return 'bad_length'
  if (!LETTER_OR_DIGIT.test(text)) return 'bad_format'
  if (hasCommentControl(text)) return 'control_char'
  if (countLineFeeds(text) > COMMENT_MAX_LINE_FEEDS) return 'too_many_lines'
  return null
}

/** The form's counter (comment_add.left and .over): code points left of the 500 after trimming; negative when over. */
export function commentCharsLeft(raw: string): number {
  return COMMENT_TEXT_MAX - codePointLength(cleanText(raw))
}

class Fail {
  readonly field: string
  readonly reason: CommentReason
  readonly error: CommentError
  constructor(field: string, reason: CommentReason, error: CommentError) {
    this.field = field
    this.reason = reason
    this.error = error
  }
}
const bad = (field: string, reason: CommentReason, error?: 'agreement_outdated'): never => {
  throw new Fail(field, reason, error ?? (reason === 'missing' || reason === 'wrong_type' ? 'bad_request' : 'invalid'))
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
function req(o: Obj, key: string, path: string): unknown {
  const v = o[key]
  return v === undefined ? bad(path, 'missing') : v
}
function reqObj(o: Obj, key: string, path: string): Obj {
  const v = req(o, key, path)
  return isObj(v) ? v : bad(path, 'wrong_type')
}
function reqString(o: Obj, key: string, path: string): string {
  const v = req(o, key, path)
  return typeof v === 'string' ? v : bad(path, 'wrong_type')
}
function reqInt(o: Obj, key: string, path: string): number {
  const v = req(o, key, path)
  return typeof v === 'number' && Number.isInteger(v) ? v : bad(path, 'wrong_type')
}

export interface CommentValidateOptions {
  /** The server's clock, epoch ms. */
  nowMs: number
  /** The agreement version the server holds current. Default COMMENT_AGREEMENT_VERSION. */
  agreementVersion?: number
  /** The oldest agreement version the server still takes. Default COMMENT_AGREEMENT_OLDEST. */
  agreementOldest?: number
}

/** Validate and normalise a comment record as the server does at `nowMs`. */
export function validateCommentRecord(input: unknown, opts: CommentValidateOptions): CommentValidation {
  try {
    return { ok: true, record: check(input, opts.nowMs, opts.agreementVersion ?? COMMENT_AGREEMENT_VERSION, opts.agreementOldest ?? COMMENT_AGREEMENT_OLDEST) }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, status: e.error === 'bad_request' ? 400 : 422, error: e.error, field: e.field, reason: e.reason }
    throw e
  }
}

function check(input: unknown, nowMs: number, agreementVersion: number, agreementOldest: number): CommentRecord {
  if (!isObj(input)) return bad('', 'wrong_type')
  const o = input

  if (reqInt(o, 'v', 'v') !== 1) bad('v', 'bad_value')

  const id = reqString(o, 'id', 'id')
  if (!UUID7.test(id)) bad('id', 'bad_format')
  const idMs = parseInt(id.slice(0, 8) + id.slice(9, 13), 16)
  if (idMs < EARLIEST_ID_MS) bad('id', 'too_old')
  if (idMs > nowMs + DAY_MS) bad('id', 'in_future')

  const p = reqObj(o, 'place', 'place')
  const placeId = reqString(p, 'id', 'place.id')
  if (!PLACE_ID.test(placeId)) bad('place.id', 'bad_format')
  const layer = reqString(p, 'layer', 'place.layer')
  if (!LAYER_KEY.test(layer)) bad('place.layer', 'bad_format')
  const name = cleanText(reqString(p, 'name', 'place.name'))
  const nameLen = codePointLength(name)
  if (nameLen < 1 || nameLen > 200) bad('place.name', 'bad_length')
  if (hasControlChar(name)) bad('place.name', 'control_char')
  const posRaw = req(p, 'pos', 'place.pos')
  if (!Array.isArray(posRaw) || posRaw.length !== 2 || !posRaw.every((x) => typeof x === 'number' && Number.isFinite(x))) bad('place.pos', 'wrong_type')
  const pos: LatLon5 = [round5((posRaw as number[])[0]!), round5((posRaw as number[])[1]!)]
  if (pos[0] < BOX.latMin || pos[0] > BOX.latMax || pos[1] < BOX.lonMin || pos[1] > BOX.lonMax) bad('place.pos', 'out_of_range')

  const day = reqString(o, 'day', 'day')
  const dn = dayNumber(day)
  if (dn === null) return bad('day', 'bad_format')
  const today = utcDayNumber(nowMs)
  if (dn < today - COMMENT_DAY_MAX_AGE_DAYS) bad('day', 'too_old')
  if (dn > today + 1) bad('day', 'in_future')

  const text = cleanText(reqString(o, 'text', 'text'))
  const tp = commentTextProblem(text)
  if (tp !== null) bad('text', tp)

  const credit = cleanText(reqString(o, 'credit', 'credit'))
  const cp = creditProblem(credit)
  if (cp !== null) bad('credit', cp)

  if (reqString(o, 'licence', 'licence') !== COMMENT_LICENCE) bad('licence', 'bad_value')

  const a = reqObj(o, 'agreement', 'agreement')
  const version = reqInt(a, 'version', 'agreement.version')
  if (version < agreementOldest || version > agreementVersion) bad('agreement.version', 'bad_value', 'agreement_outdated')
  const atMs = reqInt(a, 'atMs', 'agreement.atMs')
  if (atMs <= 0) bad('agreement.atMs', 'out_of_range')

  return { v: 1, id, place: { id: placeId, layer, name, pos }, day, text, credit, licence: COMMENT_LICENCE, agreement: { version, atMs } }
}

/** What the phone knows when the person presses Send; the builder adds the version and the licence and checks the rest. */
export interface CommentInput {
  /** Made when Send is pressed (newReportId) and never changed. */
  id: string
  place: { id: string; layer: string; name: string; pos: LatLon5 }
  /** The day written, the phone's local date (localDay). */
  day: string
  text: string
  /** The agreement's name (the shared credit name, comments.md 2.3). */
  credit: string
  agreement: { version: number; atMs: number }
}

/** Builds the record and checks it as the server will; a refusal names the field and reason. */
export function buildCommentRecord(input: CommentInput, opts: CommentValidateOptions): CommentValidation {
  return validateCommentRecord(
    {
      v: 1,
      id: input.id,
      place: { id: input.place.id, layer: input.place.layer, name: input.place.name, pos: [input.place.pos[0], input.place.pos[1]] },
      day: input.day,
      text: input.text,
      credit: input.credit,
      licence: COMMENT_LICENCE,
      agreement: { version: input.agreement.version, atMs: input.agreement.atMs },
    },
    opts,
  )
}

/** The canonical text of a validated record (keys in code-point order at every level, no spaces): the body kept and sent. */
export function commentText(record: CommentRecord): string {
  return canonicalise(record)
}
