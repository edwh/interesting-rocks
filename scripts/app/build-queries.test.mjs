// The queries of data.md sections 1.6 and 13 run against the built database and compared with a plain JavaScript filter:
// boxes with layer, tier and access filters, nearest-N with the doubling loop, and word search. They run on fixture v1
// and on a denser database made from a spread of the real data (a few thousand places of every layer and tier).
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { BOUNDS, boxAround, boxCellRanges } from '../../core/src/geo/cell.ts'
import { fold } from '../../core/src/text/fold.ts'
import { build } from './lib/build.mjs'
import { PHOTOS_ROOT, ROOT, buildFixture, readJson, removeScratch, scratch } from './lib/fixtures.mjs'
import { writeFixtureRepo } from './lib/fixture-io.mjs'

const NAME = 'queries-test'
const datasets = {}

/** Mulberry32: a seeded generator so every run asks the same questions. */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function load(label, dbFile, rawRecords) {
  const db = new DatabaseSync(dbFile, { readOnly: true })
  const rows = db.prepare('SELECT * FROM places ORDER BY n').all().map((r) => ({ ...r }))
  const detail = new Map(db.prepare('SELECT * FROM place_detail').all().map((d) => [d.n, { ...d }]))
  const layers = db.prepare('SELECT key FROM layers ORDER BY idx').all().map((l) => l.key)
  datasets[label] = { db, rows, detail, layers, rawRecords }
}

before(() => {
  const dir = scratch(NAME)
  const v1 = buildFixture('v1', path.join(dir, 'v1'))
  load('v1', v1.files.db, null)

  // a denser database: the 300 records of every layer and tier with the lowest SHA-1 of their id or name
  const real = readJson(path.join(ROOT, 'data/layers.json'))
  const records = new Map()
  const layers = real.map((L) => ({ ...L, files: [] }))
  for (const L of real) {
    for (const f of L.files) {
      const all = readJson(path.join(ROOT, f.file))
      const key = (r) => crypto.createHash('sha1').update(r.id ?? r.name).digest('hex')
      records.set(`${L.key}-${f.tier}`, all.sort((a, b) => (key(a) < key(b) ? -1 : 1)).slice(0, 300))
    }
  }
  const repo = path.join(dir, 'medium-repo')
  writeFixtureRepo(repo, { layers, records })
  const med = build({ repo, out: path.join(dir, 'medium'), photosRoot: PHOTOS_ROOT })
  load('medium', med.files.db, records)
})
after(() => {
  for (const d of Object.values(datasets)) d.db.close()
  removeScratch(NAME)
})

// ---- the queries of data.md, as the storage adapter will write them ----

/** The WHERE of a box query and its parameters; null when the box holds nothing. */
function boxWhere(box, f = {}) {
  const plan = boxCellRanges(box)
  if (plan.kind === 'none') return null
  const params = []
  let where
  if (plan.kind === 'ranges') {
    where = `(${plan.ranges.map(() => 'p.cell BETWEEN ? AND ?').join(' OR ')})`
    for (const [a, b] of plan.ranges) params.push(a, b)
    where += ' AND p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?'
  } else where = 'p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?'
  params.push(plan.box.la0, plan.box.la1, plan.box.lo0, plan.box.lo1)
  if (f.layers) {
    assert.ok(f.layers.every(Number.isInteger))
    where += ` AND p.layer IN (${f.layers.join(',')})`
  }
  if (f.tier1) where += ' AND p.tier = 1'
  if (f.access) where += ` AND p.access IN (${f.access.join(',')})`
  return { where, params, plan }
}

const boxNs = (db, box, f) => {
  const w = boxWhere(box, f)
  if (!w) return []
  return db.prepare(`SELECT p.n FROM places p WHERE ${w.where} ORDER BY p.n`).all(...w.params).map((r) => r.n)
}
const boxCount = (db, box, f) => {
  const w = boxWhere(box, f)
  return w ? db.prepare(`SELECT COUNT(*) AS c FROM places p WHERE ${w.where}`).get(...w.params).c : 0
}

const passes = (r, box, f) =>
  r.lat5 >= box.la0 && r.lat5 <= box.la1 && r.lon5 >= box.lo0 && r.lon5 <= box.lo1 &&
  (!f.layers || f.layers.includes(r.layer)) && (!f.tier1 || r.tier === 1) && (!f.access || f.access.includes(r.access))

const haversine = (la1, lo1, la2, lo2) => {
  const rad = Math.PI / 180
  const a = Math.sin(((la2 - la1) / 1e5 / 2) * rad) ** 2 + Math.cos((la1 / 1e5) * rad) * Math.cos((la2 / 1e5) * rad) * Math.sin(((lo2 - lo1) / 1e5 / 2) * rad) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(a))
}

function randomFilter(rand, layerCount) {
  const f = {}
  if (rand() < 0.5) {
    const k = 1 + Math.floor(rand() * 4)
    f.layers = [...new Set(Array.from({ length: k }, () => Math.floor(rand() * layerCount)))].sort((a, b) => a - b)
  }
  if (rand() < 0.3) f.tier1 = true
  if (rand() < 0.4) f.access = [0, 1, 2, 3].filter(() => rand() < 0.6)
  if (f.access && f.access.length === 0) f.access = [0]
  return f
}

const eachDataset = (fn) => () => {
  for (const [label, d] of Object.entries(datasets)) fn(label, d)
}

describe('box queries equal a JavaScript filter', () => {
  test('DB-GRID-01 300 seeded boxes with layer, tier and access filters give the same row numbers and counts [REQ-03]', eachDataset((label, d) => {
    const rand = rng(1)
    let nonEmpty = 0
    for (let i = 0; i < 300; i++) {
      const centre = d.rows[Math.floor(rand() * d.rows.length)]
      const dla = Math.floor(rand() ** 3 * 60000)
      const dlo = Math.floor(rand() ** 3 * 120000)
      const box = { la0: centre.lat5 - Math.floor(rand() * dla), la1: centre.lat5 + Math.floor(rand() * dla), lo0: centre.lon5 - Math.floor(rand() * dlo), lo1: centre.lon5 + Math.floor(rand() * dlo) }
      const f = randomFilter(rand, d.layers.length)
      const want = d.rows.filter((r) => passes(r, box, f)).map((r) => r.n)
      assert.deepEqual(boxNs(d.db, box, f), want, `${label} box ${i} ${JSON.stringify(box)} ${JSON.stringify(f)}`)
      assert.equal(boxCount(d.db, box, f), want.length)
      if (want.length) nonEmpty++
    }
    assert.ok(nonEmpty > 100, `${label}: ${nonEmpty} non-empty`)
  }))

  test('DB-GRID-02 boxes with edges exactly on cell borders, the -5e-05 places and the corners are exact [REQ-03]', eachDataset((label, d) => {
    const boxes = []
    for (const r of d.rows.slice(0, 60)) {
      const row = Math.floor((r.lat5 - 4900000) / 1000)
      const col = Math.floor((r.lon5 + 1100000) / 2000)
      const la0 = 4900000 + row * 1000
      const lo0 = -1100000 + col * 2000
      boxes.push({ la0, la1: la0 + 999, lo0, lo1: lo0 + 1999 }) // exactly the cell
      boxes.push({ la0, la1: la0 + 1000, lo0, lo1: lo0 + 2000 }) // one past into the next row and column
      boxes.push({ la0: la0 - 1, la1: la0, lo0: lo0 - 1, lo1: lo0 }) // touching the corner from below
      boxes.push({ la0: r.lat5, la1: r.lat5, lo0: r.lon5, lo1: r.lon5 }) // the point itself
    }
    for (const r of d.rows.filter((x) => Math.abs(x.lon5) <= 5)) {
      for (const lo of [-6, -5, -4, -1, 0, 1]) boxes.push({ la0: r.lat5 - 10, la1: r.lat5 + 10, lo0: lo, lo1: lo + 5 })
      boxes.push({ la0: r.lat5, la1: r.lat5, lo0: -5, lo1: -5 })
    }
    boxes.push(
      { la0: BOUNDS.la0, la1: BOUNDS.la0, lo0: BOUNDS.lo0, lo1: BOUNDS.lo0 }, // south-west corner
      { la0: BOUNDS.la1, la1: BOUNDS.la1, lo0: BOUNDS.lo1, lo1: BOUNDS.lo1 }, // north-east corner
      { la0: BOUNDS.la0 - 5000, la1: BOUNDS.la0, lo0: BOUNDS.lo0 - 5000, lo1: BOUNDS.lo0 + 20000 },
      { la0: 4000000, la1: 7000000, lo0: -2000000, lo1: 1000000 }, // all of it, 1200 rows: the scan fallback
      { la0: 5000000, la1: 5000000 + 129 * 1000, lo0: -100000, lo1: 100000 }, // 130 rows: the fallback
      { la0: 5000000, la1: 5000000 + 128 * 1000 - 1, lo0: -100000, lo1: 100000 }, // 128 rows: ranges
      { la0: 5200000, la1: 5100000, lo0: 0, lo1: 10 }, // upside down: nothing
    )
    let fallback = 0
    for (const box of boxes) {
      const w = boxWhere(box)
      if (w?.plan.kind === 'scan') fallback++
      const want = d.rows.filter((r) => passes(r, box, {})).map((r) => r.n)
      assert.deepEqual(boxNs(d.db, box), want, `${label} ${JSON.stringify(box)}`)
    }
    assert.ok(fallback >= 2)
    // the parameter count of the widest ranges query stays far below the oldest engine's 999 limit
    const widest = boxWhere({ la0: 5000000, la1: 5000000 + 128 * 1000 - 1, lo0: -100000, lo1: 100000 }, { layers: [1], tier1: true, access: [0] })
    assert.ok(widest.params.length <= 2 * 128 + 4)
  }))

  test('DB-GRID-03 a viewport box of central London uses the stated cell ranges and the index, and returns what a filter returns [REQ-03]', () => {
    const d = datasets.medium
    const box = { la0: 5150000, la1: 5152000, lo0: -14000, lo1: -11000 }
    const w = boxWhere(box)
    assert.deepEqual(w.plan.ranges, [[512543, 512544], [514591, 514592], [516639, 516640]])
    const plan = d.db.prepare(`EXPLAIN QUERY PLAN SELECT p.n FROM places p WHERE ${w.where}`).all(...w.params).map((r) => r.detail).join(' | ')
    assert.match(plan, /places_cell/)
    assert.equal(boxNs(d.db, box).length, d.rows.filter((r) => passes(r, box, {})).length)
  })
})

describe('nearest-N with the doubling loop equals a linear scan', () => {
  /** data.md 1.6: the loop, with the SQL order equirectangular and the result re-sorted by haversine. */
  function nearest(db, centre, n, f = {}) {
    const cosLat = Math.cos(((centre.lat5 / 1e5) * Math.PI) / 180)
    const k = cosLat * cosLat
    let r = 1000
    for (let rounds = 0; ; rounds++) {
      const box = boxAround(centre.lat5, centre.lon5, r)
      const w = box ? boxWhere(box, f) : null
      let rows = []
      if (w) {
        rows = db.prepare(`SELECT p.n, p.lat5, p.lon5, ((p.lat5 - ?) * (p.lat5 - ?) + (p.lon5 - ?) * (p.lon5 - ?) * ?) AS d2 FROM places p WHERE ${w.where} ORDER BY d2, p.n LIMIT ?`)
          .all(centre.lat5, centre.lat5, centre.lon5, centre.lon5, k, ...w.params, n)
      }
      const inscribed = (r / 1.1132) ** 2
      const covers = !box || (box.la0 <= BOUNDS.la0 && box.la1 >= BOUNDS.la1 && box.lo0 <= BOUNDS.lo0 && box.lo1 >= BOUNDS.lo1)
      if ((rows.length === n && rows[n - 1].d2 <= inscribed) || covers || rounds > 30) {
        return { rows: rows.map((x) => ({ n: x.n, d: haversine(centre.lat5, centre.lon5, x.lat5, x.lon5) })).sort((a, b) => a.d - b.d || a.n - b.n), rounds }
      }
      r *= 2
    }
  }

  test('DB-NEAR-01 100 seeded centres, N of 1, 20 and 100, with filters, give the nearest places by haversine [REQ-06]', eachDataset((label, d) => {
    const rand = rng(5)
    let doubled = 0
    for (let i = 0; i < 100; i++) {
      const base = d.rows[Math.floor(rand() * d.rows.length)]
      // a third of the centres are off the map: out at sea or in the middle of nowhere
      const centre = i % 3 === 0 ? { lat5: 5300000 + Math.floor(rand() * 600000), lon5: -1050000 + Math.floor(rand() * 400000) } : { lat5: base.lat5 + Math.floor(rand() * 600) - 300, lon5: base.lon5 + Math.floor(rand() * 900) - 450 }
      const N = [1, 20, 100][i % 3]
      const f = rand() < 0.5 ? randomFilter(rand, d.layers.length) : {}
      const all = d.rows
        .filter((r) => (!f.layers || f.layers.includes(r.layer)) && (!f.tier1 || r.tier === 1) && (!f.access || f.access.includes(r.access)))
        .map((r) => ({ n: r.n, d: haversine(centre.lat5, centre.lon5, r.lat5, r.lon5) }))
        .sort((a, b) => a.d - b.d || a.n - b.n)
      const want = all.slice(0, N)
      const got = nearest(d.db, centre, N, f)
      if (got.rounds > 0) doubled++
      assert.equal(got.rows.length, want.length, `${label} ${i}: how many`)
      // the SQL picks by the equirectangular distance, the truth is the haversine: they agree except where the Nth and
      // the next are within a fraction of a percent of each other, so only such swaps are allowed. The flat distance
      // drifts with range (the width of a degree changes on the way): under 1 percent to 100 km, up to 3 at 200 and more.
      const limit = want.length ? want[want.length - 1].d : 0
      const slack = limit > 100000 ? 1.03 : 1.01
      const wantSet = new Set(want.map((x) => x.n))
      for (const g of got.rows) if (!wantSet.has(g.n)) assert.ok(g.d <= limit * slack + 1, `${label} ${i}: ${g.n} at ${g.d} m is not among the nearest ${N} (limit ${limit})`)
      // near by, the places come in the true order: each rank is as far as the truth says, to half a percent (two stones as
      // good as equally far may change places)
      if (limit < 20000) got.rows.forEach((g, k) => assert.ok(Math.abs(g.d - want[k].d) <= want[k].d * 0.005 + 1, `${label} ${i}: rank ${k} is ${g.d} m away, not ${want[k].d}`))
    }
    assert.ok(doubled > 20, `${label}: the radius doubled in ${doubled} queries`)
  }))

  test('DB-NEAR-02 a nearest query with nothing to find stops once the box covers the bounds [REQ-06]', () => {
    const d = datasets.v1
    const centre = { lat5: 5150740, lon5: -12780 }
    const none = nearest(d.db, centre, 5, { layers: [99] })
    assert.deepEqual(none.rows, [])
    assert.ok(none.rounds <= 14, `stopped after ${none.rounds} doublings`)
  })
})

describe('word search equals a JavaScript filter', () => {
  /** data.md 13.2 and 13.3: fold, split, keep words of 2 or more characters, at most 8 of at most 64. */
  function words(text) {
    const folded = fold(text)
    const parts = folded.split(' ').filter(Boolean)
    if (folded.length < 2 || !parts.some((w) => w.length >= 2)) return null
    return parts.filter((w) => w.length >= 2).slice(0, 8).map((w) => w.slice(0, 64))
  }
  const search = (db, ws, cap = 5000) =>
    db.prepare(`SELECT s.n FROM place_search s JOIN places p ON p.n = s.n WHERE ${ws.map(() => 'instr(s.q, ?) > 0').join(' AND ')} ORDER BY CASE WHEN instr(s.q, ?) = 1 THEN 0 ELSE 1 END, length(p.name), s.n LIMIT ?`)
      .all(...ws, ws[0], cap).map((r) => r.n)

  /** What a place is found by, from the record itself: name, place, artist, author, group and the record's own kind. */
  function indexText(r) {
    return [r.name, r.place, r.detail?.artist, r.detail?.author, r.detail?.group_name, r.kind]
      .filter((v) => v !== null && v !== undefined && v !== '')
      .map((v) => fold(v))
      .filter(Boolean)
      .join('\n')
  }

  const queriesFor = (d, rand) => {
    const own = d.rows.filter((r) => r.name.length > 6)
    const take = () => own[Math.floor(rand() * own.length)]
    const q = ['cafe', 'café', 'Café', 'CAFE', 'st marys', "St Mary's", 'St Mary’s', 'angel north', 'north angel', 'ynys mon', 'Ynys Môn', 'παντα ρει', 'Πάντα', 'zzzzqqq', 'a', 'x y', 'church church', '100%', 'a_b', 'war memorial', 'the', 'oak', 'house garden', 'plaque', 'ghost', 'green man', 'rock', 'straße', 'ø']
    while (q.length < 60) {
      const r = take()
      const w = r.name.split(/\s+/)
      q.push(w.slice(0, 1 + Math.floor(rand() * 2)).join(' '), w[w.length - 1], r.place ?? r.name)
    }
    return q
  }

  test('DB-SEARCH-01 60 queries (accents, apostrophes, two words, no match, one letter) give the same ordered row numbers as a JavaScript filter [REQ-04]', eachDataset((label, d) => {
    const rand = rng(11)
    const items = d.rows.map((r) => {
      const dt = d.detail.get(r.n)
      return { n: r.n, name: r.name, q: indexText({ ...r, detail: dt }) }
    })
    let nonEmpty = 0
    let none = 0
    for (const text of queriesFor(d, rand)) {
      const ws = words(text)
      if (!ws) {
        none++
        continue
      }
      const want = items
        .filter((it) => ws.every((w) => it.q.includes(w)))
        .sort((a, b) => (a.q.startsWith(ws[0]) ? 0 : 1) - (b.q.startsWith(ws[0]) ? 0 : 1) || [...a.name].length - [...b.name].length || a.n - b.n)
        .map((it) => it.n)
      assert.deepEqual(search(d.db, ws), want, `${label}: ${JSON.stringify(text)}`)
      if (want.length) nonEmpty++
    }
    assert.ok(nonEmpty >= 25, `${label}: ${nonEmpty} queries found something`)
    assert.ok(none >= 2, 'one-letter queries start no search')
  }))

  test('DB-SEARCH-02 the word rules: two characters at least, one-letter words ignored, 8 words of 64 characters at most [REQ-04]', () => {
    assert.equal(words('a'), null)
    assert.equal(words(' a '), null)
    assert.equal(words('a b'), null)
    assert.deepEqual(words('a angel'), ['angel'])
    assert.deepEqual(words('Café  ÅNGSTRÖM'), ['cafe', 'angstrom'])
    assert.deepEqual(words('one two three four five six seven eight nine ten'), ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'])
    assert.equal(words('x'.repeat(100))[0].length, 64)
  })

  test('DB-SEARCH-03 accents, apostrophes and case do not matter, the Greek name is found, and % and _ are plain characters [REQ-04]', () => {
    const d = datasets.v1
    const hit = (text) => search(d.db, words(text)).map((n) => d.rows[n - 1].name)
    assert.ok(hit('angel north').includes('Angel of the North'))
    assert.ok(hit('ANGEL OF THE NORTH').includes('Angel of the North'))
    assert.ok(hit('παντα ρει').includes('Πάντα ῥεῖ'))
    assert.ok(hit('Παντα').includes('Πάντα ῥεῖ'))
    const apostrophe = d.rows.find((r) => r.name.includes('’'))
    assert.ok(apostrophe)
    const plain = fold(apostrophe.name).split(' ').filter((w) => w.length >= 2).slice(0, 2).join(' ')
    assert.ok(hit(plain).includes(apostrophe.name), plain)
    assert.deepEqual(search(d.db, ['%%']), [])
    assert.deepEqual(search(d.db, ['__']), [])
  })

  test('DB-SEARCH-04 the search text is name, place, artist, author, group and the own kind, folded, joined by LF, never the layer kind [REQ-04]', () => {
    const d = datasets.medium
    const listed = d.rows.find((r) => d.layers[r.layer] === 'listed' && r.kind === null)
    const q = d.db.prepare('SELECT q FROM place_search WHERE n = ?').get(listed.n).q
    assert.ok(!q.includes('building'), 'the layer-derived kind is not searched')
    assert.equal(q.split('\n')[0], fold(listed.name))
    const withArtist = d.rows.find((r) => d.detail.get(r.n)?.artist)
    const q2 = d.db.prepare('SELECT q FROM place_search WHERE n = ?').get(withArtist.n).q.split('\n')
    assert.ok(q2.includes(fold(d.detail.get(withArtist.n).artist)))
    // not searched: about, note, grade, year, region, grid
    const noted = d.rows.find((r) => d.detail.get(r.n)?.about)
    const aboutWord = fold(d.detail.get(noted.n).about).split(' ').find((w) => w.length > 12)
    if (aboutWord) assert.ok(!d.db.prepare('SELECT q FROM place_search WHERE n = ?').get(noted.n).q.includes(aboutWord))
  })
})

