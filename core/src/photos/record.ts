// The photo record (photos.md section 6.2, E29's part `record`): what the phone sends before the file, built and checked
// here by the same rules as the Go server (core/fixtures/photos/records.json, CU-PHOTO-01). The first failure, in the
// order the fixture file states, is the answer. On success the record comes back normalised: known fields only, strings
// in NFC and trimmed, positions at 5 decimals. photoRecordText gives the text sent.

import type { LatLon5 } from '../api/types'
import { PLACE_ID } from '../places/id'
import { BOX, EARLIEST_ID_MS } from '../reports/validate'
import { dayNumber, utcDayNumber } from '../reports/days'
import { canonicalise } from '../reports/canonical'
import { cleanText, codePointLength, hasControlChar, round5 } from '../reports/text'
import { creditProblem } from './credit'

/** The version of the photo agreement this app shows (the server's PHOTO_AGREEMENT). A record under another is refused. */
export const PHOTO_AGREEMENT_VERSION = 2
/**
 * The oldest version the server still takes (its PHOTO_AGREEMENT_MIN). Under version 1 a photo waits until it is checked;
 * from version 2 it is shown at once and checked afterwards (decision I-92), so the version a record carries is kept with it.
 */
export const PHOTO_AGREEMENT_OLDEST = 1
/** The licence every photo is sent under (decision I-42). */
export const PHOTO_LICENCE = 'CC-BY-SA-4.0'
/** The largest file the server takes (photos.md section 4: 8 MB). */
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024
/** Accuracy above this is not a position worth sending (the report rule, api.md 8.0.4). */
export const PHOTO_POS_MAX_ACCURACY_M = 100

export type PhotoSource = 'camera' | 'library'
export type PhotoPosFrom = 'phone' | 'file'
/** Where a photo was taken (photos.md section 5). accuracyM is absent only for a file that gives none. */
export interface PhotoPos {
  lat: number
  lon: number
  accuracyM?: number
  from: PhotoPosFrom
}
export interface PhotoRecord {
  v: 1
  id: string
  place: { id: string; layer: string; name: string; pos: LatLon5 }
  /** The visit log's client id. */
  report?: string
  takenDay: string
  source: PhotoSource
  pos?: PhotoPos
  credit: string
  licence: typeof PHOTO_LICENCE
  agreement: { version: number; atMs: number }
  /** Of the file, lower-case hex. */
  sha256: string
  bytes: number
}

export type PhotoReason = 'missing' | 'wrong_type' | 'bad_value' | 'bad_format' | 'bad_length' | 'out_of_range' | 'too_old' | 'in_future'
export type PhotoValidation =
  | { ok: true; record: PhotoRecord }
  | { ok: false; status: 400 | 422; error: 'bad_request' | 'invalid' | 'agreement_outdated'; field: string; reason: PhotoReason }

const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const LAYER_KEY = /^[a-z0-9-]{1,32}$/
const SHA256 = /^[0-9a-f]{64}$/
const DAY_MS = 86400000

class Fail {
  readonly field: string
  readonly reason: PhotoReason
  readonly error: 'bad_request' | 'invalid' | 'agreement_outdated'
  constructor(field: string, reason: PhotoReason, error: 'bad_request' | 'invalid' | 'agreement_outdated') {
    this.field = field
    this.reason = reason
    this.error = error
  }
}
const bad = (field: string, reason: PhotoReason, error?: 'agreement_outdated'): never => {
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
function reqNumber(o: Obj, key: string, path: string): number {
  const v = req(o, key, path)
  return typeof v === 'number' && Number.isFinite(v) ? v : bad(path, 'wrong_type')
}
function reqInt(o: Obj, key: string, path: string): number {
  const v = req(o, key, path)
  return typeof v === 'number' && Number.isInteger(v) ? v : bad(path, 'wrong_type')
}
function optInt(o: Obj, key: string, path: string): number | undefined {
  const v = o[key]
  if (v === undefined) return undefined
  return typeof v === 'number' && Number.isInteger(v) ? v : bad(path, 'wrong_type')
}

export interface PhotoValidateOptions {
  /** The server's clock, epoch ms. */
  nowMs: number
  /** The agreement version the server holds current. Default PHOTO_AGREEMENT_VERSION. */
  agreementVersion?: number
  /** The oldest agreement version the server still takes. Default PHOTO_AGREEMENT_OLDEST. */
  agreementOldest?: number
}

/** Validate and normalise a photo record as the server does at `nowMs`. */
export function validatePhotoRecord(input: unknown, opts: PhotoValidateOptions): PhotoValidation {
  try {
    return { ok: true, record: check(input, opts.nowMs, opts.agreementVersion ?? PHOTO_AGREEMENT_VERSION, opts.agreementOldest ?? PHOTO_AGREEMENT_OLDEST) }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, status: e.error === 'bad_request' ? 400 : 422, error: e.error, field: e.field, reason: e.reason }
    throw e
  }
}

function check(input: unknown, nowMs: number, agreementVersion: number, agreementOldest: number): PhotoRecord {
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
  if (hasControlChar(name)) bad('place.name', 'bad_format')
  const posRaw = req(p, 'pos', 'place.pos')
  if (!Array.isArray(posRaw) || posRaw.length !== 2 || !posRaw.every((x) => typeof x === 'number' && Number.isFinite(x))) bad('place.pos', 'wrong_type')
  const placePos: LatLon5 = [round5((posRaw as number[])[0]!), round5((posRaw as number[])[1]!)]
  if (placePos[0] < BOX.latMin || placePos[0] > BOX.latMax || placePos[1] < BOX.lonMin || placePos[1] > BOX.lonMax) bad('place.pos', 'out_of_range')

  let report: string | undefined
  if (o.report !== undefined) {
    if (typeof o.report !== 'string') bad('report', 'wrong_type')
    if (!UUID7.test(o.report as string)) bad('report', 'bad_format')
    report = o.report as string
  }

  const takenDay = reqString(o, 'takenDay', 'takenDay')
  const dn = dayNumber(takenDay)
  if (dn === null) return bad('takenDay', 'bad_format')
  const today = utcDayNumber(nowMs)
  if (dn < today - 400) bad('takenDay', 'too_old')
  if (dn > today + 1) bad('takenDay', 'in_future')

  const source = reqString(o, 'source', 'source')
  if (source !== 'camera' && source !== 'library') bad('source', 'bad_value')

  let pos: PhotoPos | undefined
  if (o.pos !== undefined) {
    if (!isObj(o.pos)) bad('pos', 'wrong_type')
    const q = o.pos as Obj
    const lat = round5(reqNumber(q, 'lat', 'pos.lat'))
    const lon = round5(reqNumber(q, 'lon', 'pos.lon'))
    const accRaw = optInt(q, 'accuracyM', 'pos.accuracyM')
    const fromRaw = reqString(q, 'from', 'pos.from')
    if (lat < -90 || lat > 90) bad('pos.lat', 'out_of_range')
    if (lon < -180 || lon > 180) bad('pos.lon', 'out_of_range')
    if (fromRaw !== 'phone' && fromRaw !== 'file') bad('pos.from', 'bad_value')
    if (accRaw === undefined && fromRaw === 'phone') bad('pos.accuracyM', 'missing')
    if (accRaw !== undefined && (accRaw < 0 || accRaw > PHOTO_POS_MAX_ACCURACY_M)) bad('pos.accuracyM', 'out_of_range')
    if ((source === 'camera') !== (fromRaw === 'phone')) bad('pos.from', 'bad_value')
    pos = { lat, lon, ...(accRaw !== undefined ? { accuracyM: accRaw } : {}), from: fromRaw as PhotoPosFrom }
  }

  const credit = cleanText(reqString(o, 'credit', 'credit'))
  const cp = creditProblem(credit)
  if (cp !== null) bad('credit', cp)

  if (reqString(o, 'licence', 'licence') !== PHOTO_LICENCE) bad('licence', 'bad_value')

  const a = reqObj(o, 'agreement', 'agreement')
  const version = reqInt(a, 'version', 'agreement.version')
  const atMs = reqInt(a, 'atMs', 'agreement.atMs')
  if (version < agreementOldest || version > agreementVersion) bad('agreement.version', 'bad_value', 'agreement_outdated')
  if (atMs <= 0) bad('agreement.atMs', 'out_of_range')

  const sha256 = reqString(o, 'sha256', 'sha256')
  if (!SHA256.test(sha256)) bad('sha256', 'bad_format')
  const bytes = reqInt(o, 'bytes', 'bytes')
  if (bytes < 1 || bytes > PHOTO_MAX_BYTES) bad('bytes', 'out_of_range')

  const out: PhotoRecord = {
    v: 1,
    id,
    place: { id: placeId, layer, name, pos: placePos },
    ...(report !== undefined ? { report } : {}),
    takenDay,
    source: source as PhotoSource,
    ...(pos !== undefined ? { pos } : {}),
    credit,
    licence: PHOTO_LICENCE,
    agreement: { version, atMs },
    sha256,
    bytes,
  }
  return out
}

/** What the phone knows when a photo is queued; the builder adds the version and the licence and checks the rest. */
export interface PhotoRecordInput {
  id: string
  place: { id: string; layer: string; name: string; pos: LatLon5 }
  report?: string | null
  takenDay: string
  source: PhotoSource
  /** From photoPosition; null sends none. */
  pos?: PhotoPos | null
  credit: string
  agreement: { version: number; atMs: number }
  sha256: string
  bytes: number
}

/** Builds the record and checks it as the server will; a refusal names the field and reason. */
export function buildPhotoRecord(input: PhotoRecordInput, opts: PhotoValidateOptions): PhotoValidation {
  const raw: Record<string, unknown> = {
    v: 1,
    id: input.id,
    place: { id: input.place.id, layer: input.place.layer, name: input.place.name, pos: [input.place.pos[0], input.place.pos[1]] },
    takenDay: input.takenDay,
    source: input.source,
    credit: input.credit,
    licence: PHOTO_LICENCE,
    agreement: { version: input.agreement.version, atMs: input.agreement.atMs },
    sha256: input.sha256,
    bytes: input.bytes,
  }
  if (input.report != null) raw.report = input.report
  if (input.pos != null) raw.pos = { ...input.pos }
  return validatePhotoRecord(raw, opts)
}

/** The text sent as the part `record`: keys in code-point order at every level, no spaces. */
export function photoRecordText(record: PhotoRecord): string {
  return canonicalise(record)
}
