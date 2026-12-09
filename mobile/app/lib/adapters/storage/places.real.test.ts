/// <reference types="node" />
// The same queries on the real snapshot of about 120,000 places, when `make data` has built it into
// mobile/public/data/snapshot (it is not committed): boxes, nearest and search against a plain JavaScript filter, and the
// time each takes through sqlite-wasm in Node (the phone's own speed is the emulator's to measure, data.md open issue 3).
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect } from 'vitest'
import { parseManifest } from '@rocks/core/data'
import { matchesSearch, parseSearch } from '@rocks/core/filters'
import { distanceMetres } from '@rocks/core/geo'
import type { Box, PlaceFilter, PlaceRow, PlacesStore, SqlDb } from '@rocks/core/ports'
import { placesInCircle, searchAll } from '../../list/exhaust'
import { openPlacesStore } from './places'
import { openWasmDb } from './sqlWasm'
import { itUnless } from './testing/skip'
import { loadSqliteForTests } from './testing/loadSqlite'
import { rng } from './testing/rng'

const dir = path.resolve(process.cwd(), 'public/data/snapshot')
const have = existsSync(path.join(dir, 'manifest.json'))
const it = itUnless(have, 'the real snapshot is not built (run make data)')

let raw: SqlDb
let store: PlacesStore
let rows: PlaceRow[] = []
let q = new Map<number, string>()

beforeAll(async () => {
  if (!have) return
  const parsed = parseManifest(readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  if (!parsed.ok) throw new Error(parsed.detail)
  const m = parsed.manifest
  const bytes = new Uint8Array(gunzipSync(readFileSync(path.join(dir, m.db.file))))
  raw = openWasmDb(await loadSqliteForTests(), { bytes, readOnly: true, strict: true })
  store = await openPlacesStore(raw, { contentHash: m.contentHash, places: m.counts.places })
  for (let from = 1; from <= m.counts.places; from += 5000) {
    const page = await raw.all('SELECT n, id, layer, tier, access, approx, photos, lat5, lon5, name, kind, grade, place, seen FROM places WHERE n BETWEEN ? AND ? LIMIT 5001', [from, from + 4999])
    rows.push(...(page as unknown as PlaceRow[]).map((r) => ({ ...r })))
    for (const s of await raw.all<{ n: number; q: string }>('SELECT n, q FROM place_search WHERE n BETWEEN ? AND ? LIMIT 5001', [from, from + 4999])) q.set(Number(s.n), String(s.q))
  }
}, 120000)

const rand = rng(77)
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!
const dist = (c: { lat5: number; lon5: number }, r: PlaceRow) => distanceMetres([c.lat5 / 1e5, c.lon5 / 1e5], [r.lat5 / 1e5, r.lon5 / 1e5])
const passes = (r: PlaceRow, f: PlaceFilter) => (f.layers === undefined || f.layers.includes(r.layer)) && (!f.tier1Only || r.tier === 1) && (f.access === undefined || f.access.includes(r.access))
const inBox = (r: PlaceRow, b: Box) => r.lat5 >= b.la0 && r.lat5 <= b.la1 && r.lon5 >= b.lo0 && r.lon5 <= b.lo1

describe('PlacesStore on the real snapshot', () => {
  it('AU-PLR-01 a viewport box in a dense area and a wide one equal a filter over every place, with the time of each [REQ-03]', async () => {
    expect(rows.length).toBe(store.info.layers.reduce((a, l) => a + l.placeCount, 0))
    const boxes: Box[] = [
      { la0: 5150000, la1: 5152000, lo0: -14000, lo1: -11000 },
      { la0: 5140000, la1: 5170000, lo0: -40000, lo1: 10000 },
      { la0: 5300000, la1: 5700000, lo0: -400000, lo1: 0 },
    ]
    for (let i = 0; i < 20; i++) {
      const c = pick(rows)
      const h = Math.floor(rand() ** 2 * 80000) + 100
      boxes.push({ la0: c.lat5 - h, la1: c.lat5 + h, lo0: c.lon5 - 2 * h, lo1: c.lon5 + 2 * h })
    }
    for (const box of boxes) {
      const f: PlaceFilter = rand() < 0.5 ? {} : { tier1Only: true, access: [0, 1, 2] }
      const want = rows.filter((r) => inBox(r, box) && passes(r, f))
      const t0 = performance.now()
      const got = await store.box(box, f, 5000)
      const ms = performance.now() - t0
      expect(got.truncated).toBe(want.length > 5000)
      if (!got.truncated) expect(got.rows.map((r) => r.n).sort((a, b) => a - b)).toEqual(want.map((r) => r.n))
      expect(await store.countBox(box, f)).toBe(want.length)
      expect(ms).toBeLessThan(3000)
    }
  }, 120000)

  it('AU-PLR-02 nearest 1, 20 and 100 from seeded centres equal the nearest by haversine, within the 1 percent the SQL order allows [REQ-06]', async () => {
    const times: number[] = []
    for (let i = 0; i < 25; i++) {
      const c = i < 5 ? { lat5: 5150740, lon5: -12780 } : { lat5: pick(rows).lat5 + Math.floor(rand() * 2000 - 1000), lon5: pick(rows).lon5 + Math.floor(rand() * 2000 - 1000) }
      const n = pick([1, 20, 100])
      const f: PlaceFilter = rand() < 0.5 ? {} : { layers: [0, 1, 2, 3, 4].filter(() => rand() < 0.7), tier1Only: rand() < 0.5 }
      const all = rows.filter((r) => passes(r, f)).map((r) => ({ n: r.n, d: dist(c, r) })).sort((a, b) => a.d - b.d || a.n - b.n)
      const want = all.slice(0, n)
      const t0 = performance.now()
      const got = await store.nearest(c, n, f)
      times.push(performance.now() - t0)
      expect(got.length).toBe(want.length)
      const limit = want.length ? want[want.length - 1]!.d : 0
      const wantSet = new Set(want.map((w) => w.n))
      for (const g of got) if (!wantSet.has(g.n)) expect(g.distM).toBeLessThanOrEqual(limit * 1.01 + 1)
      for (let j = 1; j < got.length; j++) expect(got[j - 1]!.distM <= got[j]!.distM).toBe(true)
    }
    console.info(`nearest on the real snapshot through sqlite-wasm in Node: median ${times.sort((a, b) => a - b)[Math.floor(times.length / 2)]!.toFixed(1)} ms, worst ${Math.max(...times).toFixed(1)} ms`)
  }, 120000)

  it('AU-PLR-03 searches for names with accents, apostrophes and several words equal a filter over the folded text of every place [REQ-04]', async () => {
    const texts = ['angel north', 'cafe', 'ynys mon', 'st marys', 'stone circle', 'goldsworthy', 'the old', 'holy well', 'war memorial', 'zzzzzq', 'ø', 'ab']
    const times: number[] = []
    for (const text of texts) {
      const query = parseSearch(text)
      const want = query === null ? [] : rows.filter((r) => matchesSearch(q.get(r.n)!, query)).map((r) => r.n)
      const t0 = performance.now()
      const got = await store.search({ text, scope: 'everything', cap: 5000 })
      times.push(performance.now() - t0)
      expect(got.truncated).toBe(want.length > 5000)
      if (want.length <= 5000) expect(new Set(got.ns), text).toEqual(new Set(want))
      else {
        expect(got.ns).toHaveLength(5000)
        const all = new Set(want)
        for (const n of got.ns) expect(all.has(n)).toBe(true)
      }
      if (want.length <= 5000) expect(await store.countSearch({ text, scope: 'everything', cap: 5000 }), text).toBe(want.length)
    }
    console.info(`search on the real snapshot: worst ${Math.max(...times).toFixed(1)} ms`)
  }, 120000)

  it('AU-PLR-04 the box and nearest queries use places_cell on the real file too [REQ-05]', async () => {
    const plan = (await raw.all<{ detail: string }>('EXPLAIN QUERY PLAN SELECT p.n FROM places p WHERE (p.cell BETWEEN ? AND ?) AND p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ? LIMIT 10', [512543, 512544, 5150000, 5152000, -14000, -11000])).map((r) => r.detail).join(' ')
    expect(plan).toContain('places_cell')
    expect(plan).not.toMatch(/SCAN (p|places)\b/)
  })
  it('AU-PLR-05 every match of a common word, and every place inside a circle, is read whole (not the first 5,000 or 500) [REQ-03][REQ-04]', async () => {
    const query = parseSearch('church')!
    const want = rows.filter((r) => matchesSearch(q.get(r.n)!, query)).map((r) => r.n)
    expect(want.length).toBeGreaterThan(5000)
    const got = await searchAll(store, { text: 'church', scope: 'everything' })
    expect([...got].sort((a, b) => a - b)).toEqual([...want].sort((a, b) => a - b))
    // London, 10 miles: more than 500 places, as the website draws them; and the words inside the same circle.
    const c: [number, number] = [51.5074, -0.1278]
    const circle = rows.filter((r) => distanceMetres(c, [r.lat5 / 1e5, r.lon5 / 1e5]) <= 16093)
    expect(circle.length).toBeGreaterThan(500)
    const inside = await placesInCircle(store, c, 16093, {})
    expect(inside.map((r) => r.n).sort((a, b) => a - b)).toEqual(circle.map((r) => r.n).sort((a, b) => a - b))
  }, 120000)
})
