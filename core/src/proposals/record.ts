// The proposal record (new-places.md section 4.2, the body of E39 POST /v1/places): what the phone sends for a place the
// person adds, built and checked here by the same rules as the Go server (core/fixtures/places/proposals.json, CU-PLACE-01).
// The first failure, in the order the fixture's `about` states, is the answer. On success the record comes back normalised:
// known fields only, name, note and nearby names in NFC and trimmed, positions at 5 decimals. proposalText gives its
// canonical text (keys sorted, no spaces), whose SHA-256 is the server's idempotency hash. Nothing here logs anything.

import type { ClientPlatform, PositionMethod } from '../api/types'
import { PLACE_ID } from '../places/id'
import { canonicalise } from '../reports/canonical'
import { dayNumber, utcDayNumber } from '../reports/days'
import { cleanText, codePointLength, countLineFeeds, hasControlChar, round5 } from '../reports/text'
import { BOX, EARLIEST_ID_MS, FIX_ACCURACY_MAX_M, PLATFORMS } from '../reports/validate'
import openLayers from '../../fixtures/places/open-layers.json' with { type: 'json' }

/**
 * The version of the rules for places this app shows (the server's PLACE_AGREEMENT). Version 2 (10 December 2026) says the
 * note is published with the place and may be edited first; version 1 said the note itself would never be published. The
 * server still takes a record under version 1 from a phone on an older app, and keeps that promise.
 */
export const PLACE_AGREEMENT_VERSION = 3
/** From this version of the rules on, a place's note is published with it (the server's places.NotePublicFrom). */
export const PLACE_NOTE_PUBLIC_FROM = 2
/** From version 3 a new place goes on the map with the next update before it is checked, and is checked afterwards (decision I-92). */
export const PLACE_POST_REVIEW_FROM = 3
/** The layers a person may propose into, in the data's order (new-places.md 3.3; the shared fixture open-layers.json). */
export const OPEN_LAYERS: readonly string[] = Object.freeze([...openLayers.open])
/** The closed layers, each with why (shown to nobody: the form says `propose.layer_closed`). */
export const CLOSED_LAYERS: Readonly<Record<string, string>> = Object.freeze({ ...openLayers.closed })
/** A place id of an added place is this followed by the proposal's client id (decision I-46). */
export const PROPOSAL_ID_PREFIX = 'ir-'
/** A position from the phone's GPS must be this good (the rule of a report's position, api.md 8.0). */
export const PROPOSAL_GPS_MAX_ACCURACY_M = 50
/** Name and note limits (new-places.md section 2 step 5), in code points after trimming. */
export const PROPOSAL_NAME_MIN = 2
export const PROPOSAL_NAME_MAX = 120
export const PROPOSAL_NOTE_MIN = 10
export const PROPOSAL_NOTE_MAX = 500
export const PROPOSAL_NOTE_MAX_LINE_FEEDS = 8
/** "Seen on" goes back at most this many days (as a report's day). */
export const PROPOSAL_DAY_MAX_AGE_DAYS = 400
/** The nearby list: places within this many metres, at most this many (new-places.md section 2 step 5). */
export const PROPOSAL_NEARBY_RADIUS_M = 150
export const PROPOSAL_NEARBY_MAX = 5

export interface ProposalPos {
  lat: number
  lon: number
  method: PositionMethod
  /** Whole metres, 1 to 50, for `gps` only. */
  accuracyM?: number
}
export interface ProposalFix {
  lat: number
  lon: number
  accuracyM: number
}
export interface ProposalNearby {
  id: string
  name: string
  layer: string
  distM: number
}
export interface ProposalRecord {
  v: 1
  /** The client id (UUIDv7): the idempotency key; the place id is `ir-` followed by it. */
  id: string
  /** Absent: "I am not sure". */
  layer?: string
  name: string
  note: string
  pos: ProposalPos
  /** The phone's own position, only for a place put by hand (method map). */
  fix?: ProposalFix
  day: string
  nearby: ProposalNearby[]
  dataVersion?: string
  agreement: { version: number; atMs: number }
  client: { app: string; platform: ClientPlatform }
}

export type ProposalReason =
  | 'missing'
  | 'wrong_type'
  | 'bad_value'
  | 'bad_format'
  | 'bad_length'
  | 'out_of_range'
  | 'too_old'
  | 'in_future'
  | 'too_many'
  | 'too_many_lines'
  | 'control_char'
  | 'part_not_allowed'
  | 'accuracy_required'
  | 'accuracy_not_allowed'
  | 'layer_closed'
export type ProposalError = 'bad_request' | 'invalid' | 'agreement_outdated'
export type ProposalValidation =
  | { ok: true; record: ProposalRecord }
  | { ok: false; status: 400 | 422; error: ProposalError; field: string; reason: ProposalReason }

const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const LAYER_KEY = /^[a-z0-9-]{1,32}$/
const DATA_VERSION = /^[A-Za-z0-9._-]{1,40}$/
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const LETTER = /\p{L}/u
const DAY_MS = 86400000

class Fail {
  readonly field: string
  readonly reason: ProposalReason
  readonly error: ProposalError
  constructor(field: string, reason: ProposalReason, error: ProposalError) {
    this.field = field
    this.reason = reason
    this.error = error
  }
}
const bad = (field: string, reason: ProposalReason, error?: 'agreement_outdated'): never => {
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

export interface ProposalValidateOptions {
  /** The server's clock, epoch ms. */
  nowMs: number
  /** The agreement version the server holds current. Default PLACE_AGREEMENT_VERSION. */
  agreementVersion?: number
}

/** Validate and normalise a proposal as the server does at `nowMs`. */
export function validateProposal(input: unknown, opts: ProposalValidateOptions): ProposalValidation {
  try {
    return { ok: true, record: check(input, opts.nowMs, opts.agreementVersion ?? PLACE_AGREEMENT_VERSION) }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, status: e.error === 'bad_request' ? 400 : 422, error: e.error, field: e.field, reason: e.reason }
    throw e
  }
}

/** The problem with a typed name (new-places.md 2 step 5, `propose.name_bad`), or null when it may be sent. */
export function proposalNameProblem(raw: string): 'control_char' | 'bad_length' | 'bad_format' | null {
  const name = cleanText(raw)
  if (hasControlChar(name)) return 'control_char'
  const n = codePointLength(name)
  if (n < PROPOSAL_NAME_MIN || n > PROPOSAL_NAME_MAX) return 'bad_length'
  if (!LETTER.test(name) || name.includes('://') || name.includes('@') || name.toLowerCase().includes('www.')) return 'bad_format'
  return null
}

/** The problem with a typed note (by a report's note rules), or null when it may be sent. */
export function proposalNoteProblem(raw: string): 'control_char' | 'too_many_lines' | 'bad_length' | null {
  const note = cleanText(raw)
  if (hasControlChar(note, true)) return 'control_char'
  if (countLineFeeds(note) > PROPOSAL_NOTE_MAX_LINE_FEEDS) return 'too_many_lines'
  const n = codePointLength(note)
  if (n < PROPOSAL_NOTE_MIN || n > PROPOSAL_NOTE_MAX) return 'bad_length'
  return null
}

/** Inside the map's box (lat 49.8 to 61, lon -10.7 to 2, bounds included) once rounded to 5 decimals. */
export function inMapBox(lat: number, lon: number): boolean {
  const a = round5(lat)
  const o = round5(lon)
  return a >= BOX.latMin && a <= BOX.latMax && o >= BOX.lonMin && o <= BOX.lonMax
}

function check(input: unknown, nowMs: number, agreementVersion: number): ProposalRecord {
  if (!isObj(input)) return bad('', 'wrong_type')
  const o = input

  if (reqInt(o, 'v', 'v') !== 1) bad('v', 'bad_value')

  const id = reqString(o, 'id', 'id')
  if (!UUID7.test(id)) bad('id', 'bad_format')
  const idMs = parseInt(id.slice(0, 8) + id.slice(9, 13), 16)
  if (idMs < EARLIEST_ID_MS) bad('id', 'too_old')
  if (idMs > nowMs + DAY_MS) bad('id', 'in_future')

  let layer: string | undefined
  if (o.layer !== undefined) {
    if (typeof o.layer !== 'string') bad('layer', 'wrong_type')
    if (!OPEN_LAYERS.includes(o.layer as string)) bad('layer', 'layer_closed')
    layer = o.layer as string
  }

  const name = cleanText(reqString(o, 'name', 'name'))
  const np = proposalNameProblem(name)
  if (np !== null) bad('name', np)

  const note = cleanText(reqString(o, 'note', 'note'))
  const notep = proposalNoteProblem(note)
  if (notep !== null) bad('note', notep)

  // pos: the types of lat, lon, method and accuracyM first, then their values in the same order
  const p = reqObj(o, 'pos', 'pos')
  const lat = round5(reqNumber(p, 'lat', 'pos.lat'))
  const lon = round5(reqNumber(p, 'lon', 'pos.lon'))
  const methodRaw = reqString(p, 'method', 'pos.method')
  const acc = optInt(p, 'accuracyM', 'pos.accuracyM')
  if (lat < BOX.latMin || lat > BOX.latMax) bad('pos.lat', 'out_of_range')
  if (lon < BOX.lonMin || lon > BOX.lonMax) bad('pos.lon', 'out_of_range')
  if (methodRaw !== 'gps' && methodRaw !== 'map') bad('pos.method', 'bad_value')
  const method = methodRaw as PositionMethod
  if (method === 'gps') {
    if (acc === undefined) bad('pos.accuracyM', 'accuracy_required')
    if ((acc as number) < 1 || (acc as number) > PROPOSAL_GPS_MAX_ACCURACY_M) bad('pos.accuracyM', 'out_of_range')
  } else if (acc !== undefined) {
    bad('pos.accuracyM', 'accuracy_not_allowed')
  }
  const pos: ProposalPos = acc === undefined ? { lat, lon, method } : { lat, lon, method, accuracyM: acc }

  // fix: only with a place put by hand, refused as a part before its contents are looked at; otherwise a report's fix
  let fix: ProposalFix | undefined
  if (o.fix !== undefined) {
    if (method !== 'map') bad('fix', 'part_not_allowed')
    if (!isObj(o.fix)) bad('fix', 'wrong_type')
    const f = o.fix as Obj
    const flat = round5(reqNumber(f, 'lat', 'fix.lat'))
    const flon = round5(reqNumber(f, 'lon', 'fix.lon'))
    const facc = reqInt(f, 'accuracyM', 'fix.accuracyM')
    if (flat < -90 || flat > 90) bad('fix.lat', 'out_of_range')
    if (flon < -180 || flon > 180) bad('fix.lon', 'out_of_range')
    if (facc < 0 || facc > FIX_ACCURACY_MAX_M) bad('fix.accuracyM', 'out_of_range')
    fix = { lat: flat, lon: flon, accuracyM: facc }
  }

  const day = reqString(o, 'day', 'day')
  const dn = dayNumber(day)
  if (dn === null) return bad('day', 'bad_format')
  const today = utcDayNumber(nowMs)
  if (dn < today - PROPOSAL_DAY_MAX_AGE_DAYS) bad('day', 'too_old')
  if (dn > today + 1) bad('day', 'in_future')

  const nb = req(o, 'nearby', 'nearby')
  if (!Array.isArray(nb)) return bad('nearby', 'wrong_type')
  if (nb.length > PROPOSAL_NEARBY_MAX) bad('nearby', 'too_many')
  const nearby: ProposalNearby[] = nb.map((e: unknown, i): ProposalNearby => {
    const base = `nearby.${i}`
    if (!isObj(e)) return bad(base, 'wrong_type')
    const nid = reqString(e, 'id', `${base}.id`)
    if (!PLACE_ID.test(nid)) bad(`${base}.id`, 'bad_format')
    const nname = cleanText(reqString(e, 'name', `${base}.name`))
    const nlen = codePointLength(nname)
    if (nlen < 1 || nlen > 200) bad(`${base}.name`, 'bad_length')
    if (hasControlChar(nname)) bad(`${base}.name`, 'control_char')
    const nlayer = reqString(e, 'layer', `${base}.layer`)
    if (!LAYER_KEY.test(nlayer)) bad(`${base}.layer`, 'bad_format')
    const distM = reqInt(e, 'distM', `${base}.distM`)
    if (distM < 0 || distM > PROPOSAL_NEARBY_RADIUS_M) bad(`${base}.distM`, 'out_of_range')
    return { id: nid, name: nname, layer: nlayer, distM }
  })

  let dataVersion: string | undefined
  if (o.dataVersion !== undefined) {
    if (typeof o.dataVersion !== 'string') bad('dataVersion', 'wrong_type')
    if (!DATA_VERSION.test(o.dataVersion as string)) bad('dataVersion', 'bad_format')
    dataVersion = o.dataVersion as string
  }

  const a = reqObj(o, 'agreement', 'agreement')
  const version = reqInt(a, 'version', 'agreement.version')
  if (version !== agreementVersion) bad('agreement.version', 'bad_value', 'agreement_outdated')
  const atMs = reqInt(a, 'atMs', 'agreement.atMs')
  if (atMs <= 0) bad('agreement.atMs', 'out_of_range')

  const c = reqObj(o, 'client', 'client')
  const app = reqString(c, 'app', 'client.app')
  if (app.length > 20 || !SEMVER.test(app)) bad('client.app', 'bad_format')
  const platform = reqString(c, 'platform', 'client.platform')
  if (!(PLATFORMS as readonly string[]).includes(platform)) bad('client.platform', 'bad_value')

  const out: ProposalRecord = {
    v: 1,
    id,
    ...(layer !== undefined ? { layer } : {}),
    name,
    note,
    pos,
    ...(fix !== undefined ? { fix } : {}),
    day,
    nearby,
    ...(dataVersion !== undefined ? { dataVersion } : {}),
    agreement: { version, atMs },
    client: { app, platform: platform as ClientPlatform },
  }
  return out
}

/** What the phone knows when the person presses Send; the builder adds the version and checks the rest. */
export interface ProposalInput {
  /** Made when Send is pressed (newReportId) and never changed. */
  id: string
  /** null: "I am not sure". */
  layer: string | null
  name: string
  note: string
  pos: ProposalPos
  /** From proposalFix; null or absent sends none. */
  fix?: ProposalFix | null
  day: string
  /** As nearbyToSend gives it: the list the person saw, nearest first. */
  nearby: readonly ProposalNearby[]
  dataVersion?: string | null
  agreement: { version: number; atMs: number }
  client: { app: string; platform: ClientPlatform }
}

/** Builds the record and checks it as the server will; a refusal names the field and reason. */
export function buildProposal(input: ProposalInput, opts: ProposalValidateOptions): ProposalValidation {
  const raw: Record<string, unknown> = {
    v: 1,
    id: input.id,
    name: input.name,
    note: input.note,
    pos: { ...input.pos },
    day: input.day,
    nearby: input.nearby.map((n) => ({ id: n.id, name: n.name, layer: n.layer, distM: n.distM })),
    agreement: { version: input.agreement.version, atMs: input.agreement.atMs },
    client: { app: input.client.app, platform: input.client.platform },
  }
  if (input.layer !== null) raw.layer = input.layer
  if (input.fix != null) raw.fix = { ...input.fix }
  if (input.dataVersion != null && input.dataVersion !== '') raw.dataVersion = input.dataVersion
  return validateProposal(raw, opts)
}

/** The canonical text of a validated record (keys in code-point order at every level, no spaces): the body kept and sent. */
export function proposalText(record: ProposalRecord): string {
  return canonicalise(record)
}

/** The permanent place id of a proposal: `ir-` followed by its client id (decision I-46). */
export function proposalPlaceId(clientId: string): string {
  return `${PROPOSAL_ID_PREFIX}${clientId}`
}

/** The client id inside an added place's id, or null for any other id. */
export function proposalIdOfPlace(placeId: string): string | null {
  if (!placeId.startsWith(PROPOSAL_ID_PREFIX)) return null
  const id = placeId.slice(PROPOSAL_ID_PREFIX.length)
  return UUID7.test(id) ? id : null
}

/** A place whose id starts `ir-` was added through the app (`card.added_app`, new-places.md 5.4). */
export function isAddedPlace(placeId: string): boolean {
  return placeId.startsWith(PROPOSAL_ID_PREFIX)
}

/**
 * Where the place is, from pick mode (new-places.md section 2 step 4): "Use my position" gives `gps` with the fix's accuracy
 * rounded up to a whole metre, and needs 50 m or better (`rough`); the cross gives `map`. Outside the map's box: `out_of_area`.
 */
export function proposalPos(
  p: { method: 'gps'; lat: number; lon: number; accuracyM: number } | { method: 'map'; lat: number; lon: number },
): { ok: true; pos: ProposalPos } | { ok: false; why: 'rough' | 'out_of_area' } {
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || !inMapBox(p.lat, p.lon)) return { ok: false, why: 'out_of_area' }
  const lat = round5(p.lat)
  const lon = round5(p.lon)
  if (p.method === 'map') return { ok: true, pos: { lat, lon, method: 'map' } }
  if (!(p.accuracyM <= PROPOSAL_GPS_MAX_ACCURACY_M) || !(p.accuracyM >= 0)) return { ok: false, why: 'rough' }
  return { ok: true, pos: { lat, lon, method: 'gps', accuracyM: Math.max(1, Math.ceil(p.accuracyM - 1e-9)) } }
}
