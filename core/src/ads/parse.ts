// Reading ads.json (REQ-18, decisions.md I-21): { "v": 1, "ads": [ { id, advertiser, title, text?, url, image?, from?,
// until? } ] }. At most MAX_ADS entries are read. An entry that breaks a rule is dropped and the others are kept; a field
// this app does not know is ignored. A list that is not JSON, not this shape or of another version is not read at all.
import type { Ad } from './types'

/** The most entries read from one list: the rest are ignored. */
export const MAX_ADS = 20
export const MAX_ID = 40
export const MAX_ADVERTISER = 40
export const MAX_TITLE = 60
export const MAX_TEXT = 90
export const MAX_URL = 512
export const MAX_IMAGE = 200

export type DropReason =
  | 'not_an_object'
  | 'id'
  | 'duplicate_id'
  | 'advertiser'
  | 'title'
  | 'text'
  | 'url'
  | 'image'
  | 'from'
  | 'until'
  | 'dates_reversed'

export interface DroppedAd {
  /** Position in the list, from 0. */
  index: number
  reason: DropReason
}

export type AdListParse =
  | { ok: true; ads: Ad[]; dropped: DroppedAd[]; /** entries past MAX_ADS that were not read */ ignored: number }
  | { ok: false; reason: 'not_json' | 'not_a_list' | 'unknown_version' }

/**
 * Plain text: characters the app's fonts carry (ux.md D-UX-03: U+0020 to U+007E, U+00A0 to U+00FF, U+2000 to U+206F,
 * U+2212, U+20AC), with no control characters, no line breaks and no angle brackets.
 */
export function isPlainText(s: string): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0) as number
    if (c === 0x3c || c === 0x3e) return false
    const ok =
      (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || (c >= 0x2000 && c <= 0x206f && c !== 0x2028 && c !== 0x2029) || c === 0x2212 || c === 0x20ac
    if (!ok) return false
  }
  return true
}

/** Length in characters (code points), not UTF-16 units. */
export function charLength(s: string): number {
  return [...s].length
}

/** Trimmed plain text of 1 to `max` characters, or null. */
function plain(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (s === '' || charLength(s) > max || !isPlainText(s)) return null
  return s
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
// The scheme in lower case, as the links port accepts it.
const HTTPS = new RegExp(`^https://${LABEL}(?:\\.${LABEL})+(?::\\d{1,5})?(?:[/?#][\\x21-\\x7e]*)?$`)

/** An https address of a named host (no user name, no spaces, plain ASCII), at most MAX_URL characters. */
export function isHttpsUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length <= MAX_URL && HTTPS.test(v)
}

const IMAGE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i

/**
 * A picture's path: relative to the data address, so the picture comes from where the list came from and no third
 * party is contacted until the person taps. Plain segments only: no scheme, no leading slash, no "..", no query.
 */
export function isImagePath(v: unknown): v is string {
  if (typeof v !== 'string' || v === '' || v.length > MAX_IMAGE || !IMAGE_EXT.test(v)) return false
  return v.split('/').every((seg) => IMAGE_SEGMENT.test(seg) && seg !== '.' && seg !== '..')
}

/** A real calendar day written YYYY-MM-DD. */
export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number) as [number, number, number]
  if (m < 1 || m > 12 || d < 1) return false
  const days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] as number
  return d <= days
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** One entry, checked. Returns the advertisement or why it was dropped. */
export function readAd(v: unknown): Ad | DropReason {
  if (!isRecord(v)) return 'not_an_object'
  const id = typeof v.id === 'string' && v.id.length <= MAX_ID && ID.test(v.id) ? v.id : null
  if (id === null) return 'id'
  const advertiser = plain(v.advertiser, MAX_ADVERTISER)
  if (advertiser === null) return 'advertiser'
  const title = plain(v.title, MAX_TITLE)
  if (title === null) return 'title'
  let text: string | undefined
  if (v.text !== undefined && v.text !== null) {
    if (typeof v.text !== 'string') return 'text'
    if (v.text.trim() !== '') {
      const t = plain(v.text, MAX_TEXT)
      if (t === null) return 'text'
      text = t
    }
  }
  if (!isHttpsUrl(v.url)) return 'url'
  if (v.image !== undefined && v.image !== null && !isImagePath(v.image)) return 'image'
  if (v.from !== undefined && v.from !== null && !isDay(v.from)) return 'from'
  if (v.until !== undefined && v.until !== null && !isDay(v.until)) return 'until'
  const from = typeof v.from === 'string' ? v.from : undefined
  const until = typeof v.until === 'string' ? v.until : undefined
  if (from !== undefined && until !== undefined && from > until) return 'dates_reversed'
  const ad: Ad = { id, advertiser, title, url: v.url }
  if (text !== undefined) ad.text = text
  if (typeof v.image === 'string') ad.image = v.image
  if (from !== undefined) ad.from = from
  if (until !== undefined) ad.until = until
  return ad
}

/** Reads the text of ads.json. Never throws. */
export function parseAdList(text: string): AdListParse {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not_json' }
  }
  if (!isRecord(doc)) return { ok: false, reason: 'not_a_list' }
  if (doc.v !== 1) return { ok: false, reason: 'unknown_version' }
  if (!Array.isArray(doc.ads)) return { ok: false, reason: 'not_a_list' }
  const read = doc.ads.slice(0, MAX_ADS)
  const ads: Ad[] = []
  const dropped: DroppedAd[] = []
  const ids = new Set<string>()
  read.forEach((entry, index) => {
    const r = readAd(entry)
    if (typeof r === 'string') dropped.push({ index, reason: r })
    else if (ids.has(r.id)) dropped.push({ index, reason: 'duplicate_id' })
    else {
      ids.add(r.id)
      ads.push(r)
    }
  })
  return { ok: true, ads, dropped, ignored: doc.ads.length - read.length }
}

/** The picture's address: the data address (which ends in "/") followed by the entry's relative path. */
export function adImageUrl(dataUrl: string, image: string): string {
  return (dataUrl.endsWith('/') ? dataUrl : `${dataUrl}/`) + image
}
