import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseSearch, matchesSearch } from '@rocks/core/filters'
import { BOUNDS } from '@rocks/core/geo'
import { distanceMetres } from '@rocks/core/geo'
import type { Box, PlaceFilter, PlaceRow, PlacesStore, Row, SqlDb, SqlTx, SqlValue } from '@rocks/core/ports'
import { fold } from '@rocks/core/text'
import { PlacesOpenError, filterFragment, openPlacesStore } from './places'
import { openWasmDb } from './sqlWasm'
import { buildFixture } from './testing/fixtures'
import { loadSqliteForTests } from './testing/loadSqlite'
import { rng } from './testing/rng'

/** Wraps a SqlDb to record every statement and its parameter count. */
function recording(db: SqlDb) {
  const log: { sql: string; params: readonly SqlValue[] }[] = []
  /** Never cleared: every statement of the file. */
  const everything: { sql: string; params: readonly SqlValue[] }[] = []
  const note = (sql: string, params: readonly SqlValue[]) => {
    log.push({ sql, params })
    everything.push({ sql, params })
  }
  const wrap = (t: SqlTx): SqlTx => ({
    all: (sql, params) => (note(sql, params ?? []), t.all(sql, params)),
    run: (sql, params) => (note(sql, params ?? []), t.run(sql, params)),
    exec: (sql) => (note(sql, []), t.exec(sql)),
  })
  const w = wrap(db)
  const out: SqlDb = { ...w, transaction: (fn) => db.transaction((tx) => fn(wrap(tx))), close: () => db.close() }
  return { db: out, log, everything }
}

let raw: SqlDb
let rec: ReturnType<typeof recording>
let store: PlacesStore
let rows: PlaceRow[]
let searchText: Map<number, string>
let layerCount: number

beforeAll(async () => {
  const sqlite3 = await loadSqliteForTests()
  const fx = buildFixture('v1')
  raw = openWasmDb(sqlite3, { bytes: fx.db, readOnly: true, strict: true })
  rec = recording(raw)
  store = await openPlacesStore(rec.db, { contentHash: fx.manifest.contentHash, places: fx.manifest.counts.places })
  rows = (
    await raw.all('SELECT n, id, layer, tier, access, approx, photos, lat5, lon5, name, kind, grade, place, seen FROM places ORDER BY n LIMIT 5000')
  ).map((r: Row) => ({ ...r })) as unknown as PlaceRow[]
  searchText = new Map((await raw.all<{ n: number; q: string }>('SELECT n, q FROM place_search LIMIT 5000')).map((r) => [Number(r.n), String(r.q)]))
  layerCount = store.info.layers.length
})
afterAll(async () => {
  await raw.close()
})

const rand = rng(20261209)
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!

function randomFilter(): PlaceFilter {
  const f: PlaceFilter = {}
  if (rand() < 0.5) f.layers = Array.from({ length: layerCount }, (_, i) => i).filter(() => rand() < 0.5)
  if (rand() < 0.4) f.tier1Only = true
  if (rand() < 0.5) f.access = ([0, 1, 2, 3] as const).filter(() => rand() < 0.6)
  return f
}
const passes = (r: PlaceRow, f: PlaceFilter) =>
  (f.layers === undefined || f.layers.includes(r.layer)) && (!f.tier1Only || r.tier === 1) && (f.access === undefined || f.access.includes(r.access))
const inBox = (r: PlaceRow, b: Box) => r.lat5 >= b.la0 && r.lat5 <= b.la1 && r.lon5 >= b.lo0 && r.lon5 <= b.lo1
const dist = (c: { lat5: number; lon5: number }, r: PlaceRow) => distanceMetres([c.lat5 / 1e5, c.lon5 / 1e5], [r.lat5 / 1e5, r.lon5 / 1e5])
const byN = (a: PlaceRow, b: PlaceRow) => a.n - b.n
const strip = (r: PlaceRow): PlaceRow => ({ n: r.n, id: r.id, layer: r.layer, tier: r.tier, access: r.access, approx: r.approx, photos: r.photos, lat5: r.lat5, lon5: r.lon5, name: r.name, kind: r.kind, grade: r.grade, place: r.place, seen: r.seen })

/** A random box around a random place, or somewhere in the bounds, of random size. */
function randomBox(): Box {
  const centre = rand() < 0.8 ? pick(rows) : { lat5: BOUNDS.la0 + Math.floor(rand() * (BOUNDS.la1 - BOUNDS.la0)), lon5: BOUNDS.lo0 + Math.floor(rand() * (BOUNDS.lo1 - BOUNDS.lo0)) }
  const h = Math.floor(rand() ** 3 * 300000) + 1
  const w = Math.floor(rand() ** 3 * 600000) + 1
  return { la0: centre.lat5 - h, la1: centre.lat5 + h, lo0: centre.lon5 - w, lo1: centre.lon5 + w }
}

describe('PlacesStore on the fixture database through sqlite-wasm', () => {
  it('AU-PLC-01 info carries the version, hash, schema, photo base and every layer with its credit [REQ-05][REQ-13]', () => {
    const fx = buildFixture('v1')
    expect(store.info.dataVersion).toBe(fx.manifest.dataVersion)
    expect(store.info.dataDate).toBe(fx.manifest.dataDate)
    expect(store.info.contentHash).toBe(fx.manifest.contentHash)
    expect(store.info.schemaVersion).toBe(1)
    expect(store.info.photoBase).toBe(fx.manifest.photoBase)
    expect(store.info.layers).toHaveLength(fx.manifest.counts.layers)
    expect(store.info.layers.map((l) => l.idx)).toEqual(store.info.layers.map((_, i) => i))
    for (const l of store.info.layers) {
      expect(l.licence, l.key).not.toBe('')
      expect(l.attribution, l.key).not.toBe('')
      expect(typeof l.defaultOn).toBe('boolean')
    }
    expect(store.info.layers.find((l) => l.key === 'listed')!.urlPrefixes).not.toBeNull()
    expect(store.info.layers.find((l) => l.key === 'goldsworthy')!.kinds ?? null).toBeNull()
  })

  it('AU-PLC-23 a layer\'s row names the glyph the app draws it with: Listed buildings as two old houses and Museums and galleries as the classical front, and Goldsworthy, public art and Green Men as drawn for them on 29 December 2026, though the database (built from the fixture, which names the classical front and the picture frame) says otherwise; the other layers as the database names them (the owner, 10 December 2026: the listed building pin "looks too much like a museum") [REQ-04]', () => {
    const icon = (key: string) => store.info.layers.find((l) => l.key === key)!.icon
    expect(icon('listed')).toBe('houses')
    expect(icon('museums')).toBe('columns')
    expect([icon('goldsworthy'), icon('artwork'), icon('greenman')]).toEqual(['sheepfold', 'sculpture', 'greenman'])
    expect(icon('plaques')).toBe('plaque')
    expect(icon('warmemorials')).toBe('poppy')
    // no two layers are drawn alike
    expect(new Set(store.info.layers.map((l) => l.icon)).size).toBe(store.info.layers.length)
  })

  it('AU-PLC-02 box equals a JavaScript filter for 300 seeded boxes and filters, with the truncation flag [REQ-03][REQ-05]', async () => {
    for (let i = 0; i < 300; i++) {
      const box = randomBox()
      const f = randomFilter()
      const want = rows.filter((r) => inBox(r, box) && passes(r, f)).sort(byN)
      const limit = pick([5, 50, 5000])
      const got = await store.box(box, f, limit)
      expect(got.truncated, `box ${i}`).toBe(want.length > limit)
      expect(got.rows.length).toBe(Math.min(want.length, limit))
      if (!got.truncated) expect(got.rows.map(strip).sort(byN)).toEqual(want)
      else for (const r of got.rows) expect(want.some((w) => w.n === r.n)).toBe(true)
      expect(await store.countBox(box, f), `count ${i}`).toBe(want.length)
    }
  })

  it('AU-PLC-02b box with nearTo gives the places nearest that point first, so a cut box keeps the middle of the view [REQ-04][REQ-05]', async () => {
    const all: PlaceFilter = {}
    const whole: Box = { la0: -9e6, la1: 9e6, lo0: -9e6, lo1: 9e6 }
    const c = { lat5: rows[0]!.lat5, lon5: rows[0]!.lon5 }
    const got = await store.box(whole, all, 5, { nearTo: c })
    expect(got.truncated).toBe(true)
    const d = (r: { lat5: number; lon5: number }) => distanceMetres([c.lat5 / 1e5, c.lon5 / 1e5], [r.lat5 / 1e5, r.lon5 / 1e5])
    const best = [...rows].sort((a, b) => d(a) - d(b) || a.n - b.n).slice(0, 5)
    expect(got.rows.map((r) => d(r)).sort((a, b) => a - b)).toEqual(best.map(d).sort((a, b) => a - b))
    expect(got.rows[0]!.n).toBe(rows[0]!.n)
  })

  it('AU-PLC-03 the edges: places on the box border, longitude -5e-05, the bounds corners, an empty box and a box outside the data [REQ-03]', async () => {
    const all: PlaceFilter = {}
    for (const r of rows) {
      const exact = await store.box({ la0: r.lat5, la1: r.lat5, lo0: r.lon5, lo1: r.lon5 }, all, 100)
      expect(exact.rows.map((x) => x.n), r.id).toContain(r.n)
    }
    const west = rows.find((r) => r.lon5 === -5)
    if (west) expect((await store.box({ la0: west.lat5 - 1, la1: west.lat5 + 1, lo0: -5, lo1: -5 }, all, 10)).rows.map((x) => x.n)).toContain(west.n)
    expect((await store.box({ la0: 1, la1: 2, lo0: 1, lo1: 2 }, all, 10)).rows).toEqual([])
    expect(await store.countBox({ la0: 6200000, la1: 6300000, lo0: 0, lo1: 1000 }, all)).toBe(0)
    expect((await store.box({ la0: 5, la1: 1, lo0: 5, lo1: 1 }, all, 10)).rows).toEqual([])
    const whole = await store.box({ la0: -9e6, la1: 9e6, lo0: -9e6, lo1: 9e6 }, all, 5000)
    expect(whole.rows).toHaveLength(rows.length)
    // more than 128 grid rows: the scan fallback gives the same answer
    const tall = { la0: BOUNDS.la0, la1: BOUNDS.la0 + 200000, lo0: BOUNDS.lo0, lo1: BOUNDS.lo1 }
    expect(await store.countBox(tall, all)).toBe(rows.filter((r) => inBox(r, tall)).length)
  })

  it('AU-PLC-04 an empty layers list or an empty access list runs no query [REQ-03]', async () => {
    const before = rec.log.length
    expect((await store.box({ la0: 5000000, la1: 5200000, lo0: -500000, lo1: 100000 }, { layers: [] }, 10)).rows).toEqual([])
    expect(await store.countBox({ la0: 5000000, la1: 5200000, lo0: -500000, lo1: 100000 }, { access: [] })).toBe(0)
    expect(await store.nearest({ lat5: 5150000, lon5: -10000 }, 5, { layers: [] })).toEqual([])
    expect(rec.log.length).toBe(before)
    expect(filterFragment({}, 18)).toBe('')
    expect(filterFragment({ layers: Array.from({ length: 18 }, (_, i) => i), access: [0, 1, 2, 3] }, 18)).toBe('')
    expect(filterFragment({ layers: [2, 0, 2], tier1Only: true, access: [1] }, 18)).toBe(' AND p.layer IN (2,0) AND p.tier = 1 AND p.access IN (1)')
  })

  it('AU-PLC-05 a layer or access list that is not made of integers is refused before any SQL is built [REQ-05]', () => {
    expect(() => filterFragment({ layers: [1, 2.5] }, 18)).toThrow(RangeError)
    expect(() => filterFragment({ layers: ['1; DROP TABLE places' as unknown as number] }, 18)).toThrow(RangeError)
    expect(() => filterFragment({ access: [Number.NaN as 0] }, 18)).toThrow(RangeError)
  })

  it('AU-PLC-06 nearest equals brute force by haversine for 100 seeded centres, N of 1, 20 and 100, with filters [REQ-06]', async () => {
    for (let i = 0; i < 100; i++) {
      const c = rand() < 0.7 ? { lat5: pick(rows).lat5 + Math.floor(rand() * 4000 - 2000), lon5: pick(rows).lon5 + Math.floor(rand() * 4000 - 2000) } : { lat5: 4980000 + Math.floor(rand() * 1100000), lon5: -1070000 + Math.floor(rand() * 1250000) }
      const n = pick([1, 20, 100])
      const f = rand() < 0.5 ? {} : randomFilter()
      const want = rows
        .filter((r) => passes(r, f))
        .map((r) => ({ r, d: dist(c, r) }))
        .sort((a, b) => a.d - b.d || a.r.n - b.r.n)
        .slice(0, n)
      const got = await store.nearest(c, n, f)
      // The SQL order is equirectangular, so a place at nearly the same distance as the Nth may swap with it (data.md
      // 1.6: under 1 percent beyond 50 km); everything else is exact and the answer is in haversine order.
      expect(got.length, `centre ${i}`).toBe(want.length)
      const limit = want.length ? want[want.length - 1]!.d : 0
      const wantSet = new Set(want.map((w) => w.r.n))
      for (const g of got) if (!wantSet.has(g.n)) expect(g.distM, `centre ${i}: ${g.n}`).toBeLessThanOrEqual(limit * 1.01 + 1)
      for (let j = 1; j < got.length; j++) expect(got[j - 1]!.distM <= got[j]!.distM).toBe(true)
      for (const g of got) expect(g.distM).toBeCloseTo(dist(c, rows.find((r) => r.n === g.n)!), 6)
      if (want.length && limit < 50000) expect(got.map((r) => r.n), `centre ${i} near`).toEqual(want.map((w) => w.r.n))
    }
  })

  it('AU-PLC-07 nearest with a clip box, a radius cap and a hidden set [REQ-06]', async () => {
    const c = { lat5: pick(rows).lat5, lon5: pick(rows).lon5 }
    const clip = randomBox()
    const wantClip = rows.filter((r) => inBox(r, clip)).map((r) => ({ r, d: dist(c, r) })).sort((a, b) => a.d - b.d || a.r.n - b.r.n).slice(0, 20)
    expect((await store.nearest(c, 20, {}, { clip })).map((r) => r.n)).toEqual(wantClip.map((w) => w.r.n))
    const capped = await store.nearest(c, 100, {}, { maxRadiusM: 50000 })
    const wantCap = rows.map((r) => ({ r, d: dist(c, r) })).filter((x) => x.d <= 50000).sort((a, b) => a.d - b.d || a.r.n - b.r.n).slice(0, 100)
    expect(capped.map((r) => r.n)).toEqual(wantCap.map((w) => w.r.n))
    const skip = new Set(rows.filter(() => rand() < 0.3).map((r) => r.n))
    const wantSkip = rows.filter((r) => !skip.has(r.n)).map((r) => ({ r, d: dist(c, r) })).sort((a, b) => a.d - b.d || a.r.n - b.r.n).slice(0, 20)
    expect((await store.nearest(c, 20, {}, { skipN: skip })).map((r) => r.n)).toEqual(wantSkip.map((w) => w.r.n))
    const everyOther = new Set(rows.map((r) => r.n).filter((n) => n > 5))
    const few = await store.nearest(c, 20, {}, { skipN: everyOther })
    expect(few.length).toBe(Math.min(20, 5))
    await expect(store.nearest(c, 501, {})).rejects.toThrow(RangeError)
    await expect(store.nearest(c, 0, {})).rejects.toThrow(RangeError)
  })

  it('AU-PLC-08 within returns the places inside the radius, nearest first, with their distance [REQ-05]', async () => {
    for (let i = 0; i < 40; i++) {
      const c = { lat5: pick(rows).lat5, lon5: pick(rows).lon5 }
      const radius = pick([30, 150, 2000, 25000])
      const want = rows.map((r) => ({ r, d: dist(c, r) })).filter((x) => x.d <= radius).sort((a, b) => a.d - b.d || a.r.n - b.r.n)
      const got = await store.within(c, radius, 500)
      expect(got.map((r) => r.n), `within ${i}`).toEqual(want.map((w) => w.r.n))
    }
    expect(await store.within({ lat5: 5150000, lon5: -10000 }, 100, 1)).toHaveLength(Math.min(1, rows.filter((r) => dist({ lat5: 5150000, lon5: -10000 }, r) <= 100).length))
  })

  it('AU-PLC-09 byNumbers, byIds, numbersForIds, namesForNumbers, byNumber, byId and aliases agree with the table, in chunks of 500 or fewer [REQ-05]', async () => {
    rec.log.length = 0
    const many = Array.from({ length: 1300 }, (_, i) => i + 1) // 1..1300: 267 exist
    const byN = await store.byNumbers(many)
    expect(byN.map((r) => r.n).sort((a, b) => a - b)).toEqual(rows.map((r) => r.n))
    const ids = [...rows.map((r) => r.id), ...Array.from({ length: 1000 }, (_, i) => `missing-${i}`)]
    expect((await store.byIds(ids)).map((r) => r.id).sort()).toEqual(rows.map((r) => r.id).sort())
    const nums = await store.numbersForIds(ids)
    expect(nums.size).toBe(rows.length)
    for (const r of rows) expect(nums.get(r.id)).toBe(r.n)
    const names = await store.namesForNumbers(many)
    expect(names.size).toBe(rows.length)
    expect(names.get(rows[0]!.n)).toBe(rows[0]!.name)
    expect((await store.byNumber(rows[3]!.n))!.id).toBe(rows[3]!.id)
    expect(await store.byNumber(999999)).toBeNull()
    expect((await store.byId(rows[4]!.id))!.n).toBe(rows[4]!.n)
    expect(await store.byId('nope')).toBeNull()
    expect((await store.aliases(['a', 'b'])).size).toBe(0)
    expect(Math.max(...rec.log.map((l) => l.params.length))).toBeLessThanOrEqual(500)
    expect(rec.log.filter((l) => l.sql.includes('IN (')).length).toBeGreaterThanOrEqual(8)
  })

  it('AU-PLC-10 card carries the detail row and at most four credits in order, and null for a number that does not exist [REQ-03][REQ-13]', async () => {
    const withPhotos = rows.filter((r) => r.photos >= 4)[0] ?? rows.filter((r) => r.photos > 0)[0]!
    const card = (await store.card(withPhotos.n))!
    expect(card.place.id).toBe(withPhotos.id)
    expect(card.photos.length).toBeLessThanOrEqual(4)
    expect(card.photos.length).toBe(Math.min(withPhotos.photos, 4))
    expect(card.photos.map((p) => p.pos)).toEqual([...card.photos.map((p) => p.pos)].sort((a, b) => a - b))
    for (const p of card.photos) {
      expect(p.src).not.toBe('')
      expect(p.licence).not.toBe('')
    }
    const raw1 = await raw.all('SELECT * FROM place_detail WHERE n = ? LIMIT 1', [withPhotos.n])
    expect(card.detail.about ?? null).toBe((raw1[0]?.about as string | undefined) ?? null)
    expect(await store.card(987654)).toBeNull()
    // a place with no detail row still has a card
    const noDetail = (await raw.all<{ n: number }>('SELECT p.n FROM places p LEFT JOIN place_detail d ON d.n = p.n WHERE d.n IS NULL LIMIT 1'))[0]
    if (noDetail) expect((await store.card(Number(noDetail.n)))!.detail.about).toBeNull()
  })

  const QUERIES = ['angel', 'angel north', 'cafe', 'ynys mon', 'st marys', 'stone', 'stone circle', 'a', 'x', 'ab', 'oak tree', 'well', 'goldsworthy', 'sheepfold arch', 'zzzzqq', 'the', 'church grade', 'Straße', 'ÅNGSTRÖM', '%', '_', 'o_o']
  /** The search of 13.2 as a plain filter over the stored folded text. */
  function wantSearch(text: string, f: PlaceFilter | null, box?: Box, restrict?: readonly number[]): PlaceRow[] {
    const q = parseSearch(text)
    if (q === null) return []
    return rows
      .filter((r) => matchesSearch(searchText.get(r.n)!, q) && (f === null || passes(r, f)) && (box === undefined || inBox(r, box)) && (restrict === undefined || restrict.includes(r.n)))
      .sort((a, b) => (searchText.get(a.n)!.startsWith(q.words[0]!) ? 0 : searchText.get(a.n)!.includes(q.words[0]!) ? 1 : 1) - (searchText.get(b.n)!.startsWith(q.words[0]!) ? 0 : 1) || a.name.length - b.name.length || a.n - b.n)
  }

  it('AU-PLC-11 the search is a word-by-word substring match on the folded text, the same as a JavaScript filter [REQ-04]', async () => {
    for (const text of QUERIES) {
      const want = wantSearch(text, null)
      const got = await store.search({ text, scope: 'everything', cap: 5000 })
      expect(new Set(got.ns), text).toEqual(new Set(want.map((r) => r.n)))
      expect(got.truncated).toBe(false)
      expect(await store.countSearch({ text, scope: 'everything', cap: 5000 }), text).toBe(want.length)
    }
  })

  it('AU-PLC-12 results with names starting with the first word come first, then shorter names, then n [REQ-04]', async () => {
    for (const text of ['st', 'stone', 'the', 'old']) {
      const q = parseSearch(text)!
      const got = (await store.search({ text, scope: 'everything', cap: 5000 })).ns
      const want = wantSearch(text, null)
      void q
      const key = (n: number) => {
        const r = rows.find((x) => x.n === n)!
        return [searchText.get(n)!.startsWith(q.words[0]!) ? 0 : 1, r.name.length, n]
      }
      for (let i = 1; i < got.length; i++) {
        const a = key(got[i - 1]!)
        const b = key(got[i]!)
        expect(a[0]! < b[0]! || (a[0] === b[0] && (a[1]! < b[1]! || (a[1] === b[1] && a[2]! < b[2]!))), `${text} at ${i}`).toBe(true)
      }
      expect(got.length).toBe(want.length)
    }
  })

  it('AU-PLC-13 one character, two one-letter words, and punctuation-only text run no search; % and _ are plain characters [REQ-04]', async () => {
    for (const text of ['a', ' ', '', 'a b']) expect(await store.search({ text, scope: 'everything', cap: 10 }), JSON.stringify(text)).toEqual({ ns: [], truncated: false })
    const pct = await store.search({ text: '%%', scope: 'everything', cap: 10 })
    expect(pct.ns.every((n) => searchText.get(n)!.includes('%%'))).toBe(true)
  })

  it('AU-PLC-14 scope shown applies the filter and everything ignores it; countSearch gives the hidden number [REQ-04]', async () => {
    const f: PlaceFilter = { layers: [0, 1, 2], tier1Only: true, access: [0, 2] }
    for (const text of ['stone', 'the', 'an']) {
      const shown = await store.search({ text, scope: 'shown', filter: f, cap: 5000 })
      const all = await store.search({ text, scope: 'everything', filter: f, cap: 5000 })
      expect(new Set(shown.ns)).toEqual(new Set(wantSearch(text, f).map((r) => r.n)))
      expect(new Set(all.ns)).toEqual(new Set(wantSearch(text, null).map((r) => r.n)))
      expect(await store.countSearch({ text, scope: 'everything', filter: f, cap: 5000 }) - (await store.countSearch({ text, scope: 'shown', filter: f, cap: 5000 }))).toBe(all.ns.length - shown.ns.length)
    }
    expect(await store.search({ text: 'stone', scope: 'shown', filter: { layers: [] }, cap: 10 })).toEqual({ ns: [], truncated: false })
  })

  it('AU-PLC-15 box and restrictTo narrow a search, restrictTo past 450 numbers still answers, and an empty list gives nothing [REQ-04]', async () => {
    const box = { la0: 5000000, la1: 5600000, lo0: -600000, lo1: 100000 }
    const text = 'the'
    expect(new Set((await store.search({ text, scope: 'everything', box, cap: 5000 })).ns)).toEqual(new Set(wantSearch(text, null, box).map((r) => r.n)))
    const restrict = [...rows.filter(() => rand() < 0.5).map((r) => r.n), ...Array.from({ length: 900 }, (_, i) => 100000 + i)]
    const got = await store.search({ text, scope: 'everything', restrictTo: restrict, cap: 5000 })
    expect(new Set(got.ns)).toEqual(new Set(wantSearch(text, null, undefined, restrict).map((r) => r.n)))
    expect(await store.countSearch({ text, scope: 'everything', restrictTo: restrict, cap: 5000 })).toBe(got.ns.length)
    expect(await store.search({ text, scope: 'everything', restrictTo: [], cap: 10 })).toEqual({ ns: [], truncated: false })
    expect(Math.max(...rec.log.map((l) => l.params.length))).toBeLessThanOrEqual(500)
  })

  it('AU-PLC-16 cap and truncated: more than the cap sets the flag and keeps the best first [REQ-04]', async () => {
    const all = await store.search({ text: 'the', scope: 'everything', cap: 5000 })
    expect(all.ns.length).toBeGreaterThan(5)
    const cut = await store.search({ text: 'the', scope: 'everything', cap: 5 })
    expect(cut).toEqual({ ns: all.ns.slice(0, 5), truncated: true })
    const exact = await store.search({ text: 'the', scope: 'everything', cap: all.ns.length })
    expect(exact.truncated).toBe(false)
  })

  it('AU-PLC-17 suggestions: order shortest gives the shortest names first [REQ-04]', async () => {
    const got = await store.search({ text: 'sto', scope: 'everything', order: 'shortest', cap: 4 })
    const lens = got.ns.map((n) => rows.find((r) => r.n === n)!.name.length)
    expect(lens).toEqual([...lens].sort((a, b) => a - b))
    expect(got.ns.length).toBeLessThanOrEqual(4)
  })

  it('AU-PLC-18 the box and nearest queries use the places_cell index and never scan places [REQ-05]', async () => {
    rec.log.length = 0
    await store.box({ la0: 5150000, la1: 5152000, lo0: -14000, lo1: -11000 }, { layers: [0, 1], tier1Only: true, access: [0, 1] }, 100)
    await store.nearest({ lat5: 5150740, lon5: -12780 }, 20, {})
    const queries = rec.log.filter((l) => /FROM places p WHERE \(p\.cell BETWEEN/.test(l.sql))
    expect(queries.length).toBeGreaterThanOrEqual(2)
    for (const q of queries) {
      const plan = (await raw.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, q.params)).map((r) => String(r.detail)).join('\n')
      expect(plan, q.sql).toContain('places_cell')
      expect(plan, q.sql).not.toMatch(/SCAN (p|places)\b/)
    }
  })

  it('AU-PLC-19 every statement the store ran obeyed the plugin rules (the database was opened strict) and carried a LIMIT where it can return many rows [REQ-05]', () => {
    const selects = rec.everything.filter((l) => /^SELECT/.test(l.sql) && !/COUNT\(\*\)/.test(l.sql) && !/WHERE (p\.)?(n|id) = \?/.test(l.sql))
    expect(selects.length).toBeGreaterThan(50)
    for (const s of selects) expect(s.sql, s.sql).toMatch(/LIMIT/)
  })
})

describe('opening a places database', () => {
  async function open(mutate: (db: SqlDb) => Promise<void>, expectOverride?: { contentHash: string; places: number }) {
    const sqlite3 = await loadSqliteForTests()
    const fx = buildFixture('v1')
    // a writable copy so the test can damage it
    const db = openWasmDb(sqlite3, { bytes: fx.db, strict: true })
    await mutate(db)
    try {
      return await openPlacesStore(db, expectOverride ?? { contentHash: fx.manifest.contentHash, places: fx.manifest.counts.places })
    } finally {
      await db.close()
    }
  }

  it('AU-PLC-20 a starred meta key that differs from the app constant refuses the file [REQ-05]', async () => {
    await expect(open((db) => db.run('UPDATE meta SET value = ? WHERE key = ?', ['9', 'schema_version']).then(() => undefined))).rejects.toBeInstanceOf(PlacesOpenError)
    await expect(open((db) => db.run('UPDATE meta SET value = ? WHERE key = ?', ['9', 'fold_version']).then(() => undefined))).rejects.toThrow(/fold_version/)
  })

  it('AU-PLC-21 a content hash or place count that is not the active one refuses the file [REQ-05]', async () => {
    const fx = buildFixture('v1')
    await expect(open(async () => {}, { contentHash: 'f'.repeat(64), places: fx.manifest.counts.places })).rejects.toThrow(/content_hash/)
    await expect(open(async () => {}, { contentHash: fx.manifest.contentHash, places: 1 })).rejects.toThrow(/place_count/)
  })

  it('AU-PLC-22 a file with no places, or bytes that are not a database, is refused [REQ-05]', async () => {
    await expect(open((db) => db.run('DELETE FROM places').then(() => undefined))).rejects.toBeInstanceOf(PlacesOpenError)
    const sqlite3 = await loadSqliteForTests()
    expect(() => openWasmDb(sqlite3, { bytes: new Uint8Array(4096).fill(7), readOnly: true })).toThrow()
  })
})
