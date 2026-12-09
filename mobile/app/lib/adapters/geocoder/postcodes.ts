// The Places near lookup (ux.md S-06, D-UX-25): towns, postcodes and places by name from postcodes.io. It sends
// only the typed text, only when asked to (the caller calls lookup on an explicit action, never per keystroke),
// and keeps the last 20 answers in memory for the run.
import { TransportError } from '@rocks/core/ports'
import type { GeocoderPort, GeoHit, HttpPort } from '@rocks/core/ports'
import { t } from '@rocks/core/text'

export const POSTCODES_BASE = 'https://api.postcodes.io'
/** A full postcode and an outward code, as the website's own patterns (WEB-041). */
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i
const OUTCODE = /^[A-Z]{1,2}\d[A-Z\d]?$/i
const REMEMBERED = 20
const TIMEOUT_MS = 10_000
const MIN_CHARS = 2

/** The lookup could not be done: no connection, a timeout or an error from the service. The text is never shown. */
export class GeocodeError extends Error {
  constructor(detail: string) {
    super(`geocode: ${detail}`)
    this.name = 'GeocodeError'
  }
}

type Json = Record<string, unknown>
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function withDetail(hit: Omit<GeoHit, 'detail'>, detail: string): GeoHit {
  return detail === '' ? hit : { ...hit, detail }
}

export class PostcodesGeocoder implements GeocoderPort {
  private readonly remembered = new Map<string, GeoHit[]>()

  constructor(
    private readonly http: HttpPort,
    private readonly base: string = POSTCODES_BASE,
  ) {}

  /** `result` of a call, or null for "not found" (404). Anything else that is not 200 is an error. */
  private async get(path: string): Promise<unknown> {
    let res
    try {
      res = await this.http.request({ method: 'GET', url: `${this.base}${path}`, timeoutMs: TIMEOUT_MS })
    } catch (e) {
      throw new GeocodeError(e instanceof TransportError ? e.kind : 'request failed')
    }
    if (res.status === 404) return null
    if (res.status !== 200) throw new GeocodeError(`status ${res.status}`)
    try {
      const body: unknown = JSON.parse(res.text)
      return isJson(body) ? (body.result ?? null) : null
    } catch {
      throw new GeocodeError('unreadable answer')
    }
  }

  async lookup(typed: string): Promise<GeoHit[]> {
    const q = typed.trim().replace(/\s+/g, ' ')
    if (q.length < MIN_CHARS) return []
    const key = q.toLowerCase()
    const kept = this.remembered.get(key)
    if (kept) {
      this.remembered.delete(key)
      this.remembered.set(key, kept)
      return kept.map((h) => ({ ...h }))
    }
    const hits = await this.ask(q)
    this.remembered.set(key, hits)
    if (this.remembered.size > REMEMBERED) {
      const oldest = this.remembered.keys().next().value
      if (oldest !== undefined) this.remembered.delete(oldest)
    }
    return hits.map((h) => ({ ...h }))
  }

  private async ask(q: string): Promise<GeoHit[]> {
    const out: GeoHit[] = []
    if (POSTCODE.test(q)) {
      const r = await this.get(`/postcodes/${encodeURIComponent(q.toUpperCase())}`)
      if (isJson(r)) {
        const lat = num(r.latitude)
        const lon = num(r.longitude)
        if (lat !== null && lon !== null) {
          out.push(withDetail({ kind: 'postcode', label: text(r.postcode) || q.toUpperCase(), lat, lon }, text(r.admin_district)))
          return out
        }
      }
    } else if (OUTCODE.test(q)) {
      const r = await this.get(`/outcodes/${encodeURIComponent(q.toUpperCase())}`)
      if (isJson(r)) {
        const lat = num(r.latitude)
        const lon = num(r.longitude)
        if (lat !== null && lon !== null) {
          const districts = Array.isArray(r.admin_district) ? r.admin_district.filter((d): d is string => typeof d === 'string') : []
          const parts = districts.slice(0, 2).join(', ')
          out.push(
            withDetail({ kind: 'outcode', label: text(r.outcode) || q.toUpperCase(), lat, lon }, parts === '' ? '' : t('near.postcode_district', { parts })),
          )
        }
      }
    }
    const places = await this.get(`/places?q=${encodeURIComponent(q)}&limit=6`)
    if (Array.isArray(places)) {
      for (const p of places) {
        if (!isJson(p)) continue
        const lat = num(p.latitude)
        const lon = num(p.longitude)
        const name = text(p.name_1)
        if (lat === null || lon === null || name === '') continue
        const detail = [text(p.local_type), text(p.district_borough) || text(p.county_unitary), text(p.region)].filter((s) => s !== '').join(', ')
        out.push(withDetail({ kind: 'place', label: name, lat, lon }, detail))
      }
    }
    return out
  }
}
