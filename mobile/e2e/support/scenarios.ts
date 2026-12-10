// What the data address serves in each scenario (testing.md 4.3). Pure functions over bytes, so the rules are tested
// without a socket (host.test.ts). The files come from `make data-fixture`: build/fixture-data/v1 and v2.
import { createHash } from 'node:crypto'

export const SCENARIOS = [
  'v1', // the snapshot the app shipped with
  'v2', // one place renamed, one moved, one dropped, one added, a layer count changed
  'corrupt-gz', // a flipped byte in each compressed file
  'corrupt-sha', // the manifest's hash does not match the file
  'truncated', // the connection closes after half the body
  'slow', // 20 KB/s
  'missing', // 404 for everything
  'old-schema', // the manifest asks for an app newer than this one
  'not-modified', // the same as v1; the manifest answers 304 to its own ETag
  'places', // v1 with the places added through the app that the server exported, built by a test at run time (support/placesData.ts)
] as const
export type Scenario = (typeof SCENARIOS)[number]

export function isScenario(s: unknown): s is Scenario {
  return typeof s === 'string' && (SCENARIOS as readonly string[]).includes(s)
}

/** The folder of fixture data a scenario starts from. */
export type Base = 'v1' | 'v2' | 'places'

export function baseOf(s: Scenario): Base {
  if (s === 'places') return 'places'
  return s === 'v1' || s === 'not-modified' ? 'v1' : 'v2'
}

export const OLD_SCHEMA_MIN_APP = '99.0.0'

/** A strong validator for a body: the first 16 hex digits of its sha1, quoted. */
export function etagOf(body: Uint8Array): string {
  return `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`
}

/** One byte in the middle of the body changed, so the length is right and the hash is not. */
export function flipByte(body: Buffer): Buffer {
  const out = Buffer.from(body)
  if (out.length === 0) return out
  const at = Math.floor(out.length / 2)
  out[at] = (out[at] as number) ^ 0xff
  return out
}

/** The manifest as a scenario serves it. Unparseable text is passed through untouched. */
export function manifestFor(s: Scenario, text: string): string {
  if (s !== 'corrupt-sha' && s !== 'old-schema') return text
  let m: Record<string, unknown>
  try {
    m = JSON.parse(text) as Record<string, unknown>
  } catch {
    return text
  }
  if (s === 'old-schema') {
    m.minAppVersion = OLD_SCHEMA_MIN_APP
  } else {
    const db = m.db as { gzipSha256?: string } | undefined
    if (db && typeof db.gzipSha256 === 'string') {
      const first = db.gzipSha256[0] === '0' ? '1' : '0'
      db.gzipSha256 = first + db.gzipSha256.slice(1)
    }
  }
  return JSON.stringify(m)
}

export interface DataReply {
  status: number
  headers: Record<string, string>
  body: Buffer
  /** Close the connection after this many bytes of body (truncated). */
  stopAfter?: number
  /** Send at this many bytes a second (slow). */
  rate?: number
}

/** The reply for one file of the data address. `read` returns the bytes of a file of the base folder, or null. */
export function dataReply(
  scenario: Scenario,
  name: string,
  read: (base: Base, name: string) => Buffer | null,
  o: { ifNoneMatch?: string; slowRate: number },
): DataReply {
  if (scenario === 'missing') return { status: 404, headers: { 'content-type': 'text/plain' }, body: Buffer.from('not found') }
  const raw = read(baseOf(scenario), name)
  if (raw === null) return { status: 404, headers: { 'content-type': 'text/plain' }, body: Buffer.from('not found') }
  const isManifest = name === 'manifest.json'
  let body = isManifest ? Buffer.from(manifestFor(scenario, raw.toString('utf8'))) : raw
  if (!isManifest && scenario === 'corrupt-gz' && name.endsWith('.gz')) body = flipByte(body)
  const headers: Record<string, string> = {
    'content-type': isManifest ? 'application/json' : name.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream',
    'content-length': String(body.length),
    'accept-ranges': 'none',
  }
  if (isManifest) {
    const tag = etagOf(body)
    headers.etag = tag
    headers['cache-control'] = 'no-cache'
    if (o.ifNoneMatch !== undefined && o.ifNoneMatch === tag) return { status: 304, headers: { etag: tag }, body: Buffer.alloc(0) }
  }
  const reply: DataReply = { status: 200, headers, body }
  if (!isManifest && scenario === 'truncated') reply.stopAfter = Math.floor(body.length / 2)
  if (!isManifest && scenario === 'slow') reply.rate = o.slowRate
  return reply
}
