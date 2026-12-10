// PlacesStore over a read-only places database (data.md 8.2, D-DATA-19), written once against the SqlDb port so the
// native plugin, sqlite-wasm and the fake all give the same answers. Every value is a bound parameter; the only text
// built into a statement are lists of integers checked with Number.isInteger and fixed fragments (rule 2, section 9).
import { checkMeta } from '@rocks/core/data'
import { BOUNDS, METRES_PER_LAT5, boxCellRanges, coveringBox, distanceMetres } from '@rocks/core/geo'
import { parseSearch } from '@rocks/core/filters'
import { layerGlyph } from '@rocks/core/icons'
import type {
  ActiveVersion,
  Box,
  LayerRow,
  NearRow,
  PhotoRow,
  PlaceCard,
  PlaceDetail,
  PlaceFilter,
  PlaceRow,
  PlacesInfo,
  PlacesStore,
  Row,
  SearchRequest,
  SearchResult,
  SqlDb,
  SqlValue,
} from '@rocks/core/ports'

/** The columns of a pin row (`PIN` in data.md 8.2). */
const PIN = 'p.n, p.id, p.layer, p.tier, p.access, p.approx, p.photos, p.lat5, p.lon5, p.name, p.kind, p.grade, p.place, p.seen'
/** An IN list never carries more than this many values (rule 6: at most 500 parameters, so the row limit is a literal). */
const CHUNK = 500
/** `restrictTo` of a search shares the statement with up to 8 words and a box, so it is cut shorter. */
const RESTRICT_CHUNK = 450
const MAX_BOX_LIMIT = 5000
const MAX_NEAREST = 500
const MAX_NEAREST_SKIP = 1000
const MAX_WITHIN = 500
const SEARCH_CAP = 5000
const MAX_ACCESS_VALUES = 4

/** The opened file is not the data the app expects (data.md 11.6). */
export class PlacesOpenError extends Error {
  constructor(detail: string) {
    super(`The map data could not be opened: ${detail}`)
    this.name = 'PlacesOpenError'
  }
}

function ints(label: string, xs: readonly number[]): string {
  for (const x of xs) if (!Number.isInteger(x)) throw new RangeError(`${label}: ${String(x)} is not an integer`)
  return xs.join(',')
}

function chunked<T>(xs: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size))
  return out
}

const marks = (n: number): string => new Array(n).fill('?').join(', ')

/** Rows as the port types them: SQLite hands back numbers and text; the database stores 0/1 for approx. */
function toPlace(r: Row): PlaceRow {
  return {
    n: Number(r.n),
    id: String(r.id),
    layer: Number(r.layer),
    tier: Number(r.tier) as 1 | 2,
    access: Number(r.access) as PlaceRow['access'],
    approx: r.approx === null || r.approx === undefined ? null : (Number(r.approx) as 0 | 1),
    photos: Number(r.photos),
    lat5: Number(r.lat5),
    lon5: Number(r.lon5),
    name: String(r.name),
    kind: (r.kind as string | null) ?? null,
    grade: (r.grade as string | null) ?? null,
    place: (r.place as string | null) ?? null,
    seen: (r.seen as string | null) ?? null,
  }
}

function parseJsonObject(text: unknown): Record<string, string> | null {
  if (typeof text !== 'string') return null
  try {
    const v: unknown = JSON.parse(text)
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, string>) : null
  } catch {
    return null
  }
}

function toLayer(r: Row): LayerRow {
  return {
    idx: Number(r.idx),
    key: String(r.key),
    name: String(r.name),
    icon: layerGlyph(String(r.key), String(r.icon)),
    family: String(r.family),
    color: String(r.color),
    ink: String(r.ink),
    description: String(r.description),
    source: String(r.source),
    licence: String(r.licence),
    attribution: String(r.attribution),
    fetched: (r.fetched as string | null) ?? null,
    curated: Number(r.curated) === 1,
    compact: Number(r.compact) === 1,
    defaultOn: Number(r.default_on) === 1,
    defaultAccess: Number(r.default_access) as LayerRow['defaultAccess'],
    placeCount: Number(r.place_count),
    tier1Count: Number(r.tier1_count),
    photoCount: Number(r.photo_count),
    urlPrefixes: parseJsonObject(r.url_prefixes),
    kinds: parseJsonObject(r.kinds),
  }
}

const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))

/** The filter fragment of 1.6, or null when the filter lets nothing through (no query is run). */
export function filterFragment(f: PlaceFilter, layerCount: number): string | null {
  let sql = ''
  if (f.layers !== undefined) {
    if (f.layers.length === 0) return null
    const distinct = [...new Set(f.layers)]
    const all = distinct.length >= layerCount && distinct.every((l) => Number.isInteger(l) && l >= 0 && l < layerCount)
    if (!all) sql += ` AND p.layer IN (${ints('layers', distinct)})`
  }
  if (f.tier1Only === true) sql += ' AND p.tier = 1'
  if (f.access !== undefined) {
    if (f.access.length === 0) return null
    const distinct = [...new Set(f.access)]
    if (distinct.length < MAX_ACCESS_VALUES) sql += ` AND p.access IN (${ints('access', distinct)})`
  }
  return sql
}

interface BoxWhere {
  sql: string
  params: SqlValue[]
}

/** The cell ranges and the position test for a box (1.6), or null when the box is outside the data bounds. */
function boxWhere(box: Box): BoxWhere | null {
  const plan = boxCellRanges(box)
  if (plan.kind === 'none') return null
  const b = plan.box
  const pos = 'p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?'
  const posParams = [b.la0, b.la1, b.lo0, b.lo1]
  if (plan.kind === 'scan') return { sql: pos, params: posParams }
  const cells = plan.ranges.map(() => 'p.cell BETWEEN ? AND ?').join(' OR ')
  return { sql: `(${cells}) AND ${pos}`, params: [...plan.ranges.flat(), ...posParams] }
}

function intersect(a: Box, b: Box): Box | null {
  const la0 = Math.max(a.la0, b.la0)
  const la1 = Math.min(a.la1, b.la1)
  const lo0 = Math.max(a.lo0, b.lo0)
  const lo1 = Math.min(a.lo1, b.lo1)
  return la0 > la1 || lo0 > lo1 ? null : { la0, la1, lo0, lo1 }
}

function distM(c: { lat5: number; lon5: number }, r: { lat5: number; lon5: number }): number {
  return distanceMetres([c.lat5 / 1e5, c.lon5 / 1e5], [r.lat5 / 1e5, r.lon5 / 1e5])
}

async function readMeta(db: SqlDb): Promise<Record<string, string>> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM meta LIMIT 100')
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}

/**
 * Opens a places database that is already open on `db`: reads meta and layers, runs the self-check of 11.6 that needs
 * only the database (the starred meta keys, and the content hash and place count when `expect` is given, and that
 * the first row can be read), and returns the store. Throws PlacesOpenError and leaves `db` open for the caller.
 */
export async function openPlacesStore(db: SqlDb, expect?: Pick<ActiveVersion, 'contentHash' | 'places'>): Promise<PlacesStoreWithMeta> {
  let meta: Record<string, string>
  let layerRows: Row[]
  try {
    meta = await readMeta(db)
    layerRows = await db.all('SELECT * FROM layers ORDER BY idx LIMIT 100')
  } catch (e) {
    throw new PlacesOpenError(e instanceof Error ? e.message : String(e))
  }
  const wanted = expect ?? { contentHash: meta.content_hash ?? '', places: Number(meta.place_count) }
  const problem = checkMeta(meta, wanted)
  if (problem !== null) throw new PlacesOpenError(problem)
  if ((await db.all('SELECT n FROM places LIMIT 1')).length === 0) throw new PlacesOpenError('the places table is empty')

  const layers = layerRows.map(toLayer)
  const info: PlacesInfo = {
    dataVersion: meta.data_version ?? '',
    dataDate: meta.data_date ?? '',
    contentHash: meta.content_hash ?? '',
    schemaVersion: Number(meta.schema_version),
    photoBase: meta.photo_base ?? '',
    layers,
  }
  return new SqlPlacesStore(db, info, meta)
}

/** A PlacesStore that also keeps the meta table it read (the app reads `min_app_version` from it). */
export type PlacesStoreWithMeta = PlacesStore & { readonly meta: Readonly<Record<string, string>> }

class SqlPlacesStore implements PlacesStoreWithMeta {
  readonly info: PlacesInfo
  readonly meta: Readonly<Record<string, string>>
  private readonly db: SqlDb

  constructor(db: SqlDb, info: PlacesInfo, meta: Record<string, string>) {
    this.db = db
    this.info = info
    this.meta = meta
  }

  private flt(f: PlaceFilter): string | null {
    return filterFragment(f, this.info.layers.length)
  }

  async box(box: Box, f: PlaceFilter, limit: number, o: { nearTo?: { lat5: number; lon5: number } } = {}): Promise<{ rows: PlaceRow[]; truncated: boolean }> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BOX_LIMIT) throw new RangeError(`box: limit ${limit} is not 1 to ${MAX_BOX_LIMIT}`)
    const flt = this.flt(f)
    const w = boxWhere(box)
    if (flt === null || w === null) return { rows: [], truncated: false }
    const c = o.nearTo
    const rows =
      c === undefined
        ? await this.db.all(`SELECT ${PIN} FROM places p WHERE ${w.sql}${flt} LIMIT ?`, [...w.params, limit + 1])
        : await this.db.all(
            `SELECT ${PIN} FROM places p WHERE ${w.sql}${flt} ORDER BY ((p.lat5 - ?) * (p.lat5 - ?) + (p.lon5 - ?) * (p.lon5 - ?) * ?), p.n LIMIT ?`,
            [...w.params, c.lat5, c.lat5, c.lon5, c.lon5, Math.cos(((c.lat5 / 1e5) * Math.PI) / 180) ** 2, limit + 1],
          )
    const truncated = rows.length > limit
    return { rows: (truncated ? rows.slice(0, limit) : rows).map(toPlace), truncated }
  }

  async countBox(box: Box, f: PlaceFilter): Promise<number> {
    const flt = this.flt(f)
    const w = boxWhere(box)
    if (flt === null || w === null) return 0
    const r = await this.db.all<{ c: number }>(`SELECT COUNT(*) AS c FROM places p WHERE ${w.sql}${flt} LIMIT 1`, w.params)
    return Number(r[0]?.c ?? 0)
  }

  async nearest(
    c: { lat5: number; lon5: number },
    n: number,
    f: PlaceFilter,
    o: { clip?: Box; skipN?: ReadonlySet<number>; maxRadiusM?: number } = {},
  ): Promise<NearRow[]> {
    const skip = o.skipN ?? new Set<number>()
    const cap = skip.size > 0 ? MAX_NEAREST_SKIP : MAX_NEAREST
    if (!Number.isInteger(n) || n < 1 || n > cap) throw new RangeError(`nearest: n ${n} is not 1 to ${cap}`)
    const flt = this.flt(f)
    if (flt === null) return []
    const limit = skip.size > 0 ? n + Math.min(skip.size, MAX_NEAREST_SKIP - n) : n
    let rows = await this.nearestLimited(c, limit, flt, o.clip, o.maxRadiusM)
    let kept = rows.filter((r) => !skip.has(r.n))
    if (skip.size > 0 && kept.length < n && rows.length === limit && limit < MAX_NEAREST_SKIP) {
      rows = await this.nearestLimited(c, MAX_NEAREST_SKIP, flt, o.clip, o.maxRadiusM)
      kept = rows.filter((r) => !skip.has(r.n))
    }
    return kept.slice(0, n)
  }

  /** The doubling loop of 1.6 for `limit` rows, re-sorted by haversine with ties on n. */
  private async nearestLimited(c: { lat5: number; lon5: number }, limit: number, flt: string, clip?: Box, maxRadiusM?: number): Promise<NearRow[]> {
    const cosLat = Math.cos(((c.lat5 / 1e5) * Math.PI) / 180)
    const k = cosLat * cosLat
    const target = clip ? intersect(BOUNDS, clip) : { ...BOUNDS }
    if (target === null) return []
    let r = 1000
    let found: Array<Row & { d2: number }> = []
    for (;;) {
      const radius = maxRadiusM !== undefined ? Math.min(r, maxRadiusM) : r
      const dla5 = Math.ceil(radius / METRES_PER_LAT5)
      const dlo5 = Math.ceil(radius / (METRES_PER_LAT5 * cosLat))
      const raw: Box = { la0: c.lat5 - dla5, la1: c.lat5 + dla5, lo0: c.lon5 - dlo5, lo1: c.lon5 + dlo5 }
      const box = intersect(raw, target)
      const covers = raw.la0 <= target.la0 && raw.la1 >= target.la1 && raw.lo0 <= target.lo0 && raw.lo1 >= target.lo1
      const w = box === null ? null : boxWhere(box)
      if (w !== null) {
        found = (await this.db.all(
          `SELECT ${PIN}, ((p.lat5 - ?) * (p.lat5 - ?) + (p.lon5 - ?) * (p.lon5 - ?) * ?) AS d2 FROM places p WHERE ${w.sql}${flt} ORDER BY d2, p.n LIMIT ?`,
          [c.lat5, c.lat5, c.lon5, c.lon5, k, ...w.params, limit],
        )) as Array<Row & { d2: number }>
      } else {
        found = []
      }
      const inscribed = (radius / METRES_PER_LAT5) ** 2
      const full = found.length === limit && Number(found[limit - 1]!.d2) <= inscribed
      if (full || covers || (maxRadiusM !== undefined && radius >= maxRadiusM)) break
      r *= 2
    }
    let rows: NearRow[] = found.map((x) => {
      const p = toPlace(x)
      return { ...p, distM: distM(c, p) }
    })
    if (maxRadiusM !== undefined) rows = rows.filter((x) => x.distM <= maxRadiusM)
    return rows.sort((a, b) => a.distM - b.distM || a.n - b.n)
  }

  async within(c: { lat5: number; lon5: number }, radiusM: number, limit: number): Promise<NearRow[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_WITHIN) throw new RangeError(`within: limit ${limit} is not 1 to ${MAX_WITHIN}`)
    const box = coveringBox(c.lat5, c.lon5, radiusM)
    const w = box === null ? null : boxWhere(box)
    if (w === null) return []
    const cosLat = Math.cos(((c.lat5 / 1e5) * Math.PI) / 180)
    const rows = await this.db.all(
      `SELECT ${PIN}, ((p.lat5 - ?) * (p.lat5 - ?) + (p.lon5 - ?) * (p.lon5 - ?) * ?) AS d2 FROM places p WHERE ${w.sql} ORDER BY d2, p.n LIMIT ?`,
      [c.lat5, c.lat5, c.lon5, c.lon5, cosLat * cosLat, ...w.params, limit],
    )
    return rows
      .map((x) => {
        const p = toPlace(x)
        return { ...p, distM: distM(c, p) }
      })
      .filter((x) => x.distM <= radiusM)
      .sort((a, b) => a.distM - b.distM || a.n - b.n)
  }

  async byNumbers(ns: readonly number[]): Promise<PlaceRow[]> {
    const out: PlaceRow[] = []
    for (const part of chunked([...new Set(ns)], CHUNK)) {
      ints('byNumbers', part)
      for (const r of await this.db.all(`SELECT ${PIN} FROM places p WHERE p.n IN (${marks(part.length)}) LIMIT 500`, part)) out.push(toPlace(r))
    }
    return out
  }

  async byIds(ids: readonly string[]): Promise<PlaceRow[]> {
    const out: PlaceRow[] = []
    for (const part of chunked([...new Set(ids)], CHUNK)) {
      for (const r of await this.db.all(`SELECT ${PIN} FROM places p WHERE p.id IN (${marks(part.length)}) LIMIT 500`, part)) out.push(toPlace(r))
    }
    return out
  }

  async numbersForIds(ids: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    for (const part of chunked([...new Set(ids)], CHUNK)) {
      for (const r of await this.db.all<{ id: string; n: number }>(`SELECT id, n FROM places WHERE id IN (${marks(part.length)}) LIMIT 500`, part)) {
        out.set(String(r.id), Number(r.n))
      }
    }
    return out
  }

  async namesForNumbers(ns: readonly number[]): Promise<Map<number, string>> {
    const out = new Map<number, string>()
    for (const part of chunked([...new Set(ns)], CHUNK)) {
      ints('namesForNumbers', part)
      for (const r of await this.db.all<{ n: number; name: string }>(`SELECT n, name FROM places WHERE n IN (${marks(part.length)}) LIMIT 500`, part)) {
        out.set(Number(r.n), String(r.name))
      }
    }
    return out
  }

  async byNumber(n: number): Promise<PlaceRow | null> {
    return (await this.byNumbers([n]))[0] ?? null
  }

  async byId(id: string): Promise<PlaceRow | null> {
    return (await this.byIds([id]))[0] ?? null
  }

  async card(n: number): Promise<PlaceCard | null> {
    const rows = await this.db.all(
      `SELECT ${PIN}, d.group_name, d.artist, d.author, d.region, d.year, d.about, d.note, d.url, d.grid, d.wikidata, d.src, d.seen_by, d.item_count FROM places p LEFT JOIN place_detail d ON d.n = p.n WHERE p.n = ? LIMIT 1`,
      [n],
    )
    const r = rows[0]
    if (r === undefined) return null
    const detail: PlaceDetail = {
      groupName: str(r.group_name),
      artist: str(r.artist),
      author: str(r.author),
      region: str(r.region),
      year: str(r.year),
      about: str(r.about),
      note: str(r.note),
      url: str(r.url),
      grid: str(r.grid),
      wikidata: str(r.wikidata),
      src: str(r.src),
      seenBy: str(r.seen_by),
      itemCount: r.item_count === null || r.item_count === undefined ? null : Number(r.item_count),
    }
    const photoRows = await this.db.all('SELECT pos, src, page, licence, artist, title, date FROM photos WHERE n = ? ORDER BY pos LIMIT 4', [n])
    const photos: PhotoRow[] = photoRows.map((p) => ({
      pos: Number(p.pos),
      src: String(p.src),
      page: String(p.page),
      licence: String(p.licence),
      artist: String(p.artist),
      title: str(p.title),
      date: str(p.date),
    }))
    return { place: toPlace(r), detail, photos }
  }

  async aliases(oldIds: readonly string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    for (const part of chunked([...new Set(oldIds)], CHUNK)) {
      for (const r of await this.db.all<{ old_id: string; id: string }>(`SELECT old_id, id FROM id_aliases WHERE old_id IN (${marks(part.length)}) LIMIT 500`, part)) {
        out.set(String(r.old_id), String(r.id))
      }
    }
    return out
  }

  /** The WHERE and parameters of a search (13.2) without the restrictTo list, or null when nothing can match. */
  private searchWhere(q: SearchRequest): { words: string[]; sql: string; params: SqlValue[] } | null {
    const parsed = parseSearch(q.text)
    if (parsed === null) return null
    let sql = parsed.words.map(() => 'instr(s.q, ?) > 0').join(' AND ')
    const params: SqlValue[] = [...parsed.words]
    if (q.scope === 'shown') {
      const flt = this.flt(q.filter ?? {})
      if (flt === null) return null
      sql += flt
    }
    if (q.box !== undefined) {
      const b = intersect(q.box, BOUNDS)
      if (b === null) return null
      sql += ' AND p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?'
      params.push(b.la0, b.la1, b.lo0, b.lo1)
    }
    return { words: parsed.words, sql, params }
  }

  async search(q: SearchRequest): Promise<SearchResult> {
    const cap = Math.min(Math.max(1, q.cap), SEARCH_CAP)
    const w = this.searchWhere(q)
    if (w === null) return { ns: [], truncated: false }
    const lists = q.restrictTo === undefined ? [null] : chunked([...new Set(q.restrictTo)], RESTRICT_CHUNK)
    if (lists.length === 0) return { ns: [], truncated: false }
    const hits: Array<{ n: number; rel: number; len: number }> = []
    for (const list of lists) {
      let sql = w.sql
      const params = [...w.params]
      if (list !== null) {
        ints('restrictTo', list)
        sql += ` AND s.n IN (${marks(list.length)})`
        params.push(...list)
      }
      const order = q.order === 'shortest' ? 'len, s.n' : 'rel, len, s.n'
      const rows = await this.db.all(
        `SELECT s.n, length(p.name) AS len, CASE WHEN instr(s.q, ?) = 1 THEN 0 ELSE 1 END AS rel FROM place_search s JOIN places p ON p.n = s.n WHERE ${sql} ORDER BY ${order} LIMIT ?`,
        [w.words[0]!, ...params, cap + 1],
      )
      for (const r of rows) hits.push({ n: Number(r.n), rel: Number(r.rel), len: Number(r.len) })
    }
    if (lists.length > 1) {
      hits.sort((a, b) => (q.order === 'shortest' ? a.len - b.len : a.rel - b.rel || a.len - b.len) || a.n - b.n)
    }
    const truncated = hits.length > cap
    return { ns: hits.slice(0, cap).map((h) => h.n), truncated }
  }

  async countSearch(q: SearchRequest): Promise<number> {
    const w = this.searchWhere(q)
    if (w === null) return 0
    const lists = q.restrictTo === undefined ? [null] : chunked([...new Set(q.restrictTo)], RESTRICT_CHUNK)
    let total = 0
    for (const list of lists) {
      let sql = w.sql
      const params = [...w.params]
      if (list !== null) {
        ints('restrictTo', list)
        sql += ` AND s.n IN (${marks(list.length)})`
        params.push(...list)
      }
      const r = await this.db.all<{ c: number }>(`SELECT COUNT(*) AS c FROM place_search s JOIN places p ON p.n = s.n WHERE ${sql} LIMIT 1`, params)
      total += Number(r[0]?.c ?? 0)
    }
    return total
  }

  async close(): Promise<void> {
    await this.db.close()
  }
}
