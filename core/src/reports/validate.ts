// Report validation: the same answers as the Go server (api.md 8.0, fixtures/reports/valid and invalid). The first failure,
// in the order written in fixtures/reports/README.md, is the answer. On success the report comes back normalised: known
// fields only, strings in NFC and trimmed, positions at 5 decimals, needs sorted. canonicalise() gives its stored text.

import type { ReportReason } from '../api/errors'
import type {
  ReportAccess,
  ClientPlatform,
  Condition,
  DetailField,
  Need,
  Origin,
  Outcome,
  PresenceBand,
  Report,
  ReportDetail,
  PositionMethod,
} from '../api/types'
import { distanceMetres } from '../geo/distance'
import { dayNumber, utcDayNumber } from './days'
import { cleanText, codePointLength, countLineFeeds, hasControlChar, round5 } from './text'

export type ReportValidation =
  | { ok: true; report: Report }
  | { ok: false; status: 400 | 422; error: 'bad_request' | 'invalid'; field: string; reason: ReportReason }

export interface ValidateOptions {
  /** The server's clock, epoch ms. */
  nowMs: number
}

export const OUTCOMES: readonly Outcome[] = ['found', 'not_found', 'not_looked']
export const ORIGINS: readonly Origin[] = ['sheet', 'notification']
export const CONDITIONS: readonly Condition[] = ['good', 'fair', 'poor', 'very_poor', 'cant_tell']
export const NEEDS: readonly Need[] = ['repair', 'clean', 'vegetation', 'safety', 'path', 'signage', 'other']
export const ACCESSES: readonly ReportAccess[] = ['open', 'limited', 'restricted']
export const METHODS: readonly PositionMethod[] = ['gps', 'map']
export const DETAIL_FIELDS: readonly DetailField[] = ['name', 'kind', 'year', 'artist', 'description', 'layer', 'position', 'other']
export const BANDS: readonly PresenceBand[] = ['at', 'near', 'away', 'unknown']
export const PLATFORMS: readonly ClientPlatform[] = ['android', 'ios', 'web']

/** Parts each outcome may carry (api.md D-API-30). */
export type PartName = 'presence' | 'fix' | 'condition' | 'needs' | 'gone' | 'access' | 'position' | 'details' | 'note'
export const PART_MATRIX: Record<Outcome, readonly PartName[]> = {
  found: ['presence', 'fix', 'condition', 'needs', 'access', 'position', 'details', 'note'],
  not_found: ['presence', 'fix', 'gone', 'access', 'details', 'note'],
  not_looked: ['presence', 'details', 'note'],
}

/** The most a fix's accuracy may be, in whole metres (api.md 8.0.4): the presence rule's own limit. */
export const FIX_ACCURACY_MAX_M = 100

/** The UK and Ireland box of api.md. */
export const BOX = { latMin: 49.8, latMax: 61, lonMin: -10.7, lonMax: 2 } as const
export const MIN_MOVE_M = 5
export const MAX_MOVE_M = 50000
/** 2026-01-01T00:00:00Z: no report id is older. */
export const EARLIEST_ID_MS = 1767225600000
const DAY_MS = 86400000

const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const PLACE_ID = /^[a-z0-9][a-z0-9-]{0,79}$/
const LAYER_KEY = /^[a-z0-9-]{1,32}$/
const WIKIDATA = /^Q[0-9]{1,12}$/
const DATA_VERSION = /^[A-Za-z0-9._-]{1,40}$/
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

class Fail {
  readonly status: 400 | 422
  readonly error: 'bad_request' | 'invalid'
  readonly field: string
  readonly reason: ReportReason
  constructor(status: 400 | 422, error: 'bad_request' | 'invalid', field: string, reason: ReportReason) {
    this.status = status
    this.error = error
    this.field = field
    this.reason = reason
  }
}
const bad = (field: string, reason: ReportReason): never => {
  throw new Fail(reason === 'missing' || reason === 'wrong_type' ? 400 : 422, reason === 'missing' || reason === 'wrong_type' ? 'bad_request' : 'invalid', field, reason)
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)

function req(o: Obj, key: string, path: string): unknown {
  const v = o[key]
  if (v === undefined) return bad(path, 'missing')
  return v
}
function reqObj(o: Obj, key: string, path: string): Obj {
  const v = req(o, key, path)
  return isObj(v) ? v : bad(path, 'wrong_type')
}
function reqString(o: Obj, key: string, path: string): string {
  const v = req(o, key, path)
  return typeof v === 'string' ? v : bad(path, 'wrong_type')
}
function optString(o: Obj, key: string, path: string): string | undefined {
  const v = o[key]
  if (v === undefined) return undefined
  return typeof v === 'string' ? v : bad(path, 'wrong_type')
}
function reqNumber(o: Obj, key: string, path: string): number {
  const v = req(o, key, path)
  return typeof v === 'number' && Number.isFinite(v) ? v : bad(path, 'wrong_type')
}
function optInt(o: Obj, key: string, path: string): number | undefined {
  const v = o[key]
  if (v === undefined) return undefined
  return typeof v === 'number' && Number.isInteger(v) ? v : bad(path, 'wrong_type')
}
function oneOf<T extends string>(s: string, list: readonly T[], path: string): T {
  return (list as readonly string[]).includes(s) ? (s as T) : bad(path, 'bad_value')
}

function posPair(v: unknown, path: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'number' || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    return bad(path, 'wrong_type')
  }
  return [round5(v[0]), round5(v[1])]
}
function inBox(lat: number, lon: number): boolean {
  return lat >= BOX.latMin && lat <= BOX.latMax && lon >= BOX.lonMin && lon <= BOX.lonMax
}

/** Validate and normalise a report as the server does at `nowMs`. */
export function validateReport(input: unknown, opts: ValidateOptions): ReportValidation {
  try {
    return { ok: true, report: check(input, opts.nowMs) }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, status: e.status, error: e.error, field: e.field, reason: e.reason }
    throw e
  }
}

function check(input: unknown, nowMs: number): Report {
  if (!isObj(input)) return bad('', 'wrong_type')
  const o = input

  // v
  const vRaw = req(o, 'v', 'v')
  if (typeof vRaw !== 'number' || !Number.isInteger(vRaw)) bad('v', 'wrong_type')
  if ((vRaw as number) > 1) bad('v', 'report_version_unsupported')
  if (vRaw !== 1) bad('v', 'bad_value')

  // id
  const id = reqString(o, 'id', 'id')
  if (!UUID7.test(id)) bad('id', 'bad_format')
  const idMs = parseInt(id.slice(0, 8) + id.slice(9, 13), 16)
  if (idMs < EARLIEST_ID_MS) bad('id', 'too_old')
  if (idMs > nowMs + DAY_MS) bad('id', 'in_future')

  // place
  const p = reqObj(o, 'place', 'place')
  const placeId = reqString(p, 'id', 'place.id')
  if (!PLACE_ID.test(placeId)) bad('place.id', 'bad_format')
  const layer = reqString(p, 'layer', 'place.layer')
  if (!LAYER_KEY.test(layer)) bad('place.layer', 'bad_format')
  const name = cleanText(reqString(p, 'name', 'place.name'))
  const nameLen = codePointLength(name)
  if (nameLen < 1 || nameLen > 200) bad('place.name', 'bad_length')
  if (hasControlChar(name)) bad('place.name', 'control_char')
  const pos = posPair(req(p, 'pos', 'place.pos'), 'place.pos')
  if (!inBox(pos[0], pos[1])) bad('place.pos', 'out_of_range')
  const place: Report['place'] = { id: placeId, layer, name, pos }
  const srcRaw = optString(p, 'src', 'place.src')
  if (srcRaw !== undefined) {
    const src = cleanText(srcRaw)
    if (codePointLength(src) > 200) bad('place.src', 'bad_length')
    place.src = src
  }
  const wd = optString(p, 'wikidata', 'place.wikidata')
  if (wd !== undefined) {
    if (!WIKIDATA.test(wd)) bad('place.wikidata', 'bad_format')
    place.wikidata = wd
  }
  const dv = optString(p, 'dataVersion', 'place.dataVersion')
  if (dv !== undefined) {
    if (!DATA_VERSION.test(dv)) bad('place.dataVersion', 'bad_format')
    place.dataVersion = dv
  }

  // day: a real date, from 400 days before to 1 day after the server's UTC date
  const day = reqString(o, 'day', 'day')
  const dn = dayNumber(day)
  if (dn === null) bad('day', 'bad_format')
  const today = utcDayNumber(nowMs)
  if ((dn as number) < today - 400) bad('day', 'too_old')
  if ((dn as number) > today + 1) bad('day', 'in_future')

  // outcome and origin
  const outcome = oneOf(reqString(o, 'outcome', 'outcome'), OUTCOMES, 'outcome')
  const originRaw = optString(o, 'origin', 'origin')
  const origin = originRaw === undefined ? undefined : oneOf(originRaw, ORIGINS, 'origin')
  if (origin === 'notification' && outcome !== 'found') bad('outcome', 'bad_value')
  const allowed = (part: PartName): boolean => (origin === 'notification' ? part === 'presence' : PART_MATRIX[outcome].includes(part))
  const has = (key: string): boolean => o[key] !== undefined
  const gate = (part: PartName): boolean => {
    if (!has(part)) return false
    if (!allowed(part)) bad(part, 'part_not_allowed')
    return true
  }

  const report: Report = { v: 1, id, place, day, outcome, client: { app: '', platform: 'android' } }
  if (origin !== undefined) report.origin = origin

  // presence
  if (gate('presence')) report.presence = checkPresence(o.presence)

  // fix: where the phone was (I-31)
  if (gate('fix')) report.fix = checkFix(o.fix)

  // condition
  if (gate('condition')) {
    if (typeof o.condition !== 'string') bad('condition', 'wrong_type')
    report.condition = oneOf(o.condition as string, CONDITIONS, 'condition')
  }

  // needs
  if (gate('needs')) {
    const n = o.needs
    if (!Array.isArray(n)) bad('needs', 'wrong_type')
    const arr = n as unknown[]
    if (arr.length < 1) bad('needs', 'bad_length')
    const seen = new Set<string>()
    arr.forEach((x, i) => {
      if (typeof x !== 'string') bad(`needs.${i}`, 'wrong_type')
      const need = oneOf(x as string, NEEDS, `needs.${i}`)
      if (seen.has(need)) bad(`needs.${i}`, 'duplicate')
      seen.add(need)
    })
    report.needs = [...seen].sort() as Need[]
  }

  // gone
  if (gate('gone')) {
    if (typeof o.gone !== 'boolean') bad('gone', 'wrong_type')
    if (o.gone !== true) bad('gone', 'bad_value')
    report.gone = true
  }

  // access
  if (gate('access')) {
    if (typeof o.access !== 'string') bad('access', 'wrong_type')
    report.access = oneOf(o.access as string, ACCESSES, 'access')
  }

  // position
  if (gate('position')) report.position = checkPosition(o.position, pos)

  // details
  if (gate('details')) report.details = checkDetails(o.details)

  // note
  if (gate('note')) {
    if (typeof o.note !== 'string') bad('note', 'wrong_type')
    const note = cleanText(o.note as string)
    const len = codePointLength(note)
    if (len < 1 || len > 500) bad('note', 'bad_length')
    if (hasControlChar(note, true)) bad('note', 'control_char')
    if (countLineFeeds(note) > 8) bad('note', 'too_many_lines')
    report.note = note
  }

  // client
  const c = reqObj(o, 'client', 'client')
  const app = reqString(c, 'app', 'client.app')
  if (app.length > 20 || !SEMVER.test(app)) bad('client.app', 'bad_format')
  const platform = oneOf(reqString(c, 'platform', 'client.platform'), PLATFORMS, 'client.platform')
  report.client = { app, platform }
  return report
}

function checkPresence(v: unknown): NonNullable<Report['presence']> {
  if (!isObj(v)) return bad('presence', 'wrong_type')
  const band = oneOf(reqString(v, 'band', 'presence.band'), BANDS, 'presence.band')
  const distanceM = optInt(v, 'distanceM', 'presence.distanceM')
  const accuracyM = optInt(v, 'accuracyM', 'presence.accuracyM')
  const inconsistent = (): never => bad('presence', 'presence_inconsistent')
  if (band === 'at' || band === 'near') {
    if (distanceM === undefined || accuracyM === undefined) inconsistent()
    const maxD = band === 'at' ? 250 : 500
    const maxA = band === 'at' ? 50 : 100
    if ((distanceM as number) < 0 || (distanceM as number) > maxD) inconsistent()
    if ((accuracyM as number) < 5 || (accuracyM as number) > maxA) inconsistent()
    return { band, distanceM: distanceM as number, accuracyM: accuracyM as number }
  }
  if (distanceM !== undefined || accuracyM !== undefined) inconsistent()
  return { band }
}

function reqInt(o: Obj, key: string, path: string): number {
  const v = req(o, key, path)
  return typeof v === 'number' && Number.isInteger(v) ? v : bad(path, 'wrong_type')
}

/** api.md 8.0.4: types of lat, lon, accuracyM in that order, then their ranges; lat and lon rounded before the range check. */
function checkFix(v: unknown): NonNullable<Report['fix']> {
  if (!isObj(v)) return bad('fix', 'wrong_type')
  const lat = round5(reqNumber(v, 'lat', 'fix.lat'))
  const lon = round5(reqNumber(v, 'lon', 'fix.lon'))
  const accuracyM = reqInt(v, 'accuracyM', 'fix.accuracyM')
  if (lat < -90 || lat > 90) bad('fix.lat', 'out_of_range')
  if (lon < -180 || lon > 180) bad('fix.lon', 'out_of_range')
  if (accuracyM < 0 || accuracyM > FIX_ACCURACY_MAX_M) bad('fix.accuracyM', 'out_of_range')
  return { lat, lon, accuracyM }
}

function checkPosition(v: unknown, placePos: [number, number]): NonNullable<Report['position']> {
  if (!isObj(v)) return bad('position', 'wrong_type')
  const lat = round5(reqNumber(v, 'lat', 'position.lat'))
  const lon = round5(reqNumber(v, 'lon', 'position.lon'))
  if (lat < BOX.latMin || lat > BOX.latMax) bad('position.lat', 'out_of_range')
  if (lon < BOX.lonMin || lon > BOX.lonMax) bad('position.lon', 'out_of_range')
  const method = oneOf(reqString(v, 'method', 'position.method'), METHODS, 'position.method')
  const acc = optInt(v, 'accuracyM', 'position.accuracyM')
  if (method === 'gps') {
    if (acc === undefined) bad('position.accuracyM', 'accuracy_required')
    if ((acc as number) < 1 || (acc as number) > 50) bad('position.accuracyM', 'out_of_range')
  } else if (acc !== undefined) {
    bad('position.accuracyM', 'accuracy_not_allowed')
  }
  const moved = distanceMetres(placePos, [lat, lon])
  if (moved < MIN_MOVE_M) bad('position', 'move_too_small')
  if (moved > MAX_MOVE_M) bad('position', 'move_too_far')
  const out: NonNullable<Report['position']> = { lat, lon, method }
  if (acc !== undefined) out.accuracyM = acc
  return out
}

function checkDetails(v: unknown): ReportDetail[] {
  if (!Array.isArray(v)) return bad('details', 'wrong_type')
  if (v.length > 5) bad('details', 'too_many')
  const seen = new Set<string>()
  let others = 0
  const out: ReportDetail[] = []
  v.forEach((d: unknown, i) => {
    const base = `details.${i}`
    if (!isObj(d)) return bad(base, 'wrong_type')
    const field = oneOf(reqString(d, 'field', `${base}.field`), DETAIL_FIELDS, `${base}.field`)
    if (field === 'other') {
      if (++others > 2) bad(`${base}.field`, 'duplicate')
    } else {
      if (seen.has(field)) bad(`${base}.field`, 'duplicate')
      seen.add(field)
    }
    const text = cleanText(reqString(d, 'text', `${base}.text`))
    const len = codePointLength(text)
    if (len > 200 || (len < 1 && field !== 'position')) bad(`${base}.text`, 'bad_length')
    if (hasControlChar(text)) bad(`${base}.text`, 'control_char')
    out.push({ field, text })
  })
  return out
}
