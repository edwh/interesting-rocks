// Tests of the committed fixtures (data.md section 5): the roles exist, every group of anomalies is present, v2 is what
// make-v2 derives from v1, and the named places are in both.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { makeV2, differences } from './lib/make-v2.mjs'
import { FIXTURES, buildFixture, fixtureDir, readJson, removeScratch, roles, scratch } from './lib/fixtures.mjs'
import { readFixtureRepo } from './lib/fixture-io.mjs'

const NAME = 'fixtures-test'
let v1
let v2
let db1
let db2
let rec1 // all raw v1 records as { key, tier, r }

before(() => {
  const dir = scratch(NAME)
  v1 = buildFixture('v1', path.join(dir, 'v1'))
  v2 = buildFixture('v2', path.join(dir, 'v2'))
  db1 = new DatabaseSync(v1.files.db, { readOnly: true })
  db2 = new DatabaseSync(v2.files.db, { readOnly: true })
  const { records } = readFixtureRepo(fixtureDir('v1'))
  rec1 = [...records].flatMap(([k, list]) => list.map((r) => ({ key: k.replace(/-\d$/, ''), tier: Number(k.slice(-1)), r })))
})
after(() => {
  db1?.close()
  db2?.close()
  removeScratch(NAME)
})

describe('fixture roles', () => {
  test('DB-FIX-01 every role of v1 names a place that is in the built database under that layer [REQ-15]', () => {
    const r = roles('v1')
    const q = db1.prepare('SELECT l.key AS layer, p.name FROM places p JOIN layers l ON l.idx = p.layer WHERE p.id = ?')
    let checked = 0
    for (const [role, want] of Object.entries(r)) {
      assert.ok(want.id, `role ${role} has an id`)
      const row = q.get(want.id)
      assert.ok(row, `role ${role}: ${want.id} is in the database`)
      assert.equal(row.layer, want.layer, `role ${role}: layer`)
      assert.equal(row.name.trim(), want.name.trim(), `role ${role}: name`)
      checked++
    }
    assert.ok(checked > 150)
  })

  test('DB-FIX-02 every role of v2 is a place of v2 (or of v1 where it was removed), under the layer it names [REQ-15]', () => {
    const r2 = roles('v2')
    const gone = new Set(['removedAlone', 'removedTwin', 'removedTwoCandidates', 'layerMoved'])
    for (const [role, want] of Object.entries(r2)) {
      const inV2 = db2.prepare('SELECT l.key AS layer FROM places p JOIN layers l ON l.idx = p.layer WHERE p.id = ?').get(want.id)
      const inV1 = db1.prepare('SELECT 1 AS x FROM places WHERE id = ?').get(want.id)
      if (gone.has(role)) {
        assert.equal(inV2, undefined, `${role} is not in v2`)
        assert.ok(inV1, `${role} is in v1`)
      } else {
        assert.ok(inV2, `${role} is in v2`)
        assert.equal(inV2.layer, want.layer, `${role}: layer`)
      }
    }
  })

  test('DB-FIX-03 each scenario of v2 is set up as data.md 5 and 7.4 say: twin, two candidates, reused id, alias [REQ-15]', () => {
    const r = roles('v2')
    const row = (db, id) => db.prepare('SELECT p.id, p.name, p.lat5, p.lon5, l.key AS layer FROM places p JOIN layers l ON l.idx = p.layer WHERE p.id = ?').get(id)
    const metres = (a, b) => {
      const R = Math.PI / 180
      const h = Math.sin(((b.lat5 - a.lat5) / 1e5 * R) / 2) ** 2 + Math.cos((a.lat5 / 1e5) * R) * Math.cos((b.lat5 / 1e5) * R) * Math.sin(((b.lon5 - a.lon5) / 1e5 * R) / 2) ** 2
      return 2 * 6371000 * Math.asin(Math.sqrt(h))
    }
    // RC-08: the twin stays in another layer, within 150 m, with the same name
    const removedTwin = row(db1, r.removedTwin.id)
    const twin = row(db2, r.twin.id)
    assert.notEqual(twin.layer, removedTwin.layer)
    assert.equal(twin.name.toLowerCase(), removedTwin.name.toLowerCase())
    assert.ok(metres(removedTwin, twin) <= 150)
    // RC-09: two same-name candidates 60 m and 110 m from the removed place
    const removed = row(db1, r.removedTwoCandidates.id)
    const near = metres(removed, row(db2, r.candidateNear.id))
    const far = metres(removed, row(db2, r.candidateFar.id))
    assert.ok(Math.abs(near - 60) < 1, `near ${near}`)
    assert.ok(Math.abs(far - 110) < 1, `far ${far}`)
    assert.equal(row(db2, r.candidateNear.id).name, removed.name)
    // RC-02, RC-03: moved 20 and 200 m, same name
    for (const [role, m] of [['moved20', 20], ['moved200', 200]]) {
      const d = metres(row(db1, r[role].id), row(db2, r[role].id))
      assert.ok(Math.abs(d - m) < 1, `${role} moved ${d}`)
      assert.equal(row(db1, r[role].id).name, row(db2, r[role].id).name)
    }
    // RC-04: renamed in place
    assert.equal(metres(row(db1, r.renamed.id), row(db2, r.renamed.id)), 0)
    assert.notEqual(row(db1, r.renamed.id).name, row(db2, r.renamed.id).name)
    // RC-05: the id names another stop about 190 m away; the original is added under a new id at its old position
    const before = row(db1, r.reusedId.id)
    const after = row(db2, r.reusedId.id)
    const original = row(db2, r.reusedOriginal.id)
    assert.ok(Math.abs(metres(before, after) - 190) < 5, `reused ${metres(before, after)}`)
    assert.notEqual(before.name, after.name)
    assert.equal(original.name, before.name)
    assert.equal(metres(before, original), 0)
    // RC-10: a layer move under a new id, with the alias
    const aliases = db2.prepare('SELECT old_id, id FROM id_aliases').all().map((a) => ({ ...a }))
    assert.deepEqual(aliases, [{ old_id: r.layerMoved.id, id: r.layerMovedTo.id }])
    assert.notEqual(row(db2, r.layerMovedTo.id).layer, r.layerMoved.layer)
    // RC-13 and the count: places added and removed
    const added = db2.prepare('SELECT COUNT(*) AS c FROM places').get().c - db1.prepare('SELECT COUNT(*) AS c FROM places').get().c
    assert.equal(added, 6 - 4, 'six places appear (two candidates, the original, the moved one, two new) and four go (three removed, the moved one)')
  })

  test('DB-FIX-04 the committed v2 is what make-v2 derives from v1 and its changes list [REQ-15]', () => {
    assert.deepEqual(differences(makeV2()), [])
  })

  test('DB-FIX-05 v2 is a newer release than v1: the same data date and a higher revision [REQ-05]', () => {
    assert.equal(v1.manifest.dataDate, v2.manifest.dataDate)
    assert.equal(v1.manifest.revision, 0)
    assert.equal(v2.manifest.revision, 1)
    assert.notEqual(v1.manifest.contentHash, v2.manifest.contentHash)
  })

  test('DB-FIX-06 the named places are in v1 and in v2 under the layers named-places.json gives [REQ-15]', () => {
    const named = readJson(path.join(FIXTURES, 'named-places.json'))
    assert.ok(named.places.length >= 8)
    assert.ok(named.places.some((p) => p.name === 'Angel of the North'))
    for (const p of named.places) {
      for (const db of [db1, db2]) {
        const row = db.prepare('SELECT l.key AS layer, p.name FROM places p JOIN layers l ON l.idx = p.layer WHERE p.id = ?').get(p.id)
        assert.ok(row, `${p.id} is present`)
        assert.equal(row.layer, p.layer)
        assert.equal(row.name, p.name)
      }
    }
  })
})

describe('fixture v1 groups', () => {
  let serial = 30
  const has = (label, pred, atLeast = 1) => test(`DB-FIX-${serial++} ${label} [REQ-15]`, () => {
    const n = rec1.filter(({ key, tier, r }) => pred(r, key, tier)).length
    assert.ok(n >= atLeast, `${label}: found ${n}, wanted at least ${atLeast}`)
  })
  const photos = (r) => r.photos ?? []

  test('DB-FIX-07 the 18 layers of the fixture are layers of the real data, in the real order, each with its tier-1 and tier-2 places [REQ-15]', () => {
    // The fixture keeps the 18 layers it was made from; layers added to the real data since (seven on 24 Dec 2026) are
    // held by the real-data tests (build-real.test.mjs), not copied into the fixture.
    const real = readJson(path.join(fixtureDir('v1'), '../../../../data/layers.json'))
    const mine = readJson(path.join(fixtureDir('v1'), 'data/layers.json'))
    const realKeys = real.map((l) => l.key)
    assert.deepEqual(mine.map((l) => l.key), realKeys.filter((k) => mine.some((l) => l.key === k)))
    assert.equal(mine.length, 18)
    for (const L of real.filter((l) => mine.some((m) => m.key === l.key))) {
      for (const f of L.files) {
        const kept = rec1.filter((x) => x.key === L.key && x.tier === f.tier).length
        assert.ok(kept >= Math.min(4, f.count), `${L.key} tier ${f.tier}: ${kept} kept of ${f.count}`)
      }
    }
    assert.deepEqual(mine.filter((l) => l.compact).map((l) => l.key).sort(), ['artwork', 'listed', 'milestones', 'museums', 'plaques', 'warmemorials'])
  })

  test('DB-FIX-08 the size is that of a fixture: a few hundred places and under 400 KB of JSON [REQ-15]', () => {
    assert.ok(rec1.length >= 200 && rec1.length <= 400, `${rec1.length} places`)
    let bytes = 0
    for (const f of fs.readdirSync(path.join(fixtureDir('v1'), 'data/layers'))) bytes += fs.statSync(path.join(fixtureDir('v1'), 'data/layers', f)).size
    assert.ok(bytes < 400_000, `${bytes} bytes`)
  })

  // ids
  has('one record has no id', (r) => !r.id)
  has('four ids carry their own layer key as a prefix', (r, k) => (r.id ?? '').startsWith(`${k}-`), 4)
  has('five Charm Bracelet Trail stops share one Wikidata id', (r) => r.wikidata === 'Q6189579', 5)
  has('an artwork id and its plain Wikidata twin', (r) => r.id === 'artwork-wd-q2297133')
  has('the plain twin of that artwork id', (r) => r.id === 'wd-q2297133')
  has('ghostsigns-lgs-sons and its -2', (r) => r.id === 'ghostsigns-lgs-sons-2')
  has('an id of 75 or more characters', (r) => (r.id ?? '').length >= 75)
  // names
  has('three untrimmed names', (r) => r.name !== r.name.trim(), 3)
  has('the 358-character name', (r) => r.name.length === 358)
  has('a Greek name', (r) => r.name === 'Πάντα ῥεῖ')
  has('Gaelic and Welsh diacritics', (r) => /[àèìòù]/.test(r.name), 2)
  has('a curly apostrophe', (r) => r.name.includes('’'))
  has('a name with no letter or digit', (r) => !/[\p{L}\p{N}]/u.test(r.name.trim()))
  // links
  has('three bare domains', (r) => r.url && !r.url.startsWith('http') && r.url.includes('.'), 3)
  has('two junk links', (r) => r.url === 'website' || r.url === 'Q113370209', 2)
  has('an http link', (r) => (r.url ?? '').startsWith('http:'))
  has('a very long link', (r) => (r.url ?? '').length >= 185)
  // dates
  has('seen as a year only', (r) => r.seen && r.seen.length === 4)
  has('seen as a year and month', (r) => r.seen && r.seen.length === 7)
  has('seen before 1900', (r) => r.seen && r.seen < '1900')
  has('seenBy an osm node', (r) => (r.seenBy ?? '').startsWith('osm node'))
  has('seenBy an osm way', (r) => (r.seenBy ?? '').startsWith('osm way'))
  has('seenBy an osm relation', (r) => (r.seenBy ?? '').startsWith('osm relation'))
  // photos
  has('four photos on one place', (r) => photos(r).length === 4)
  has('a photo with no date', (r) => photos(r).some((p) => !('date' in p)), 1)
  has('a photo dated by year only', (r) => photos(r).some((p) => (p.date ?? '').length === 4))
  has('three relative Geograph paths', (r) => photos(r).some((p) => !p.src.startsWith('http')), 3)
  has('a licence with a jurisdiction suffix', (r) => photos(r).some((p) => / [a-z]{2}$/.test(p.license)))
  has('a CC0 photo', (r) => photos(r).some((p) => p.license === 'CC0'))
  has('a Public domain photo', (r) => photos(r).some((p) => p.license === 'Public domain'))
  has('a CC BY 2.5 photo', (r) => photos(r).some((p) => p.license === 'CC BY 2.5'))
  has('an artist of 80 characters or more', (r) => photos(r).some((p) => p.artist.length >= 80))
  has('a 747-character src', (r) => photos(r).some((p) => p.src.length === 747))
  // access and quality
  has('gone places', (r) => r.access === 'gone', 3)
  has('limited places', (r) => r.access === 'limited', 1)
  has('unknown places', (r) => r.access === 'unknown', 1)
  has('a gone place in a curated layer', (r, k) => r.access === 'gone' && ['goldsworthy', 'writers'].includes(k))
  has('approx true', (r) => r.approx === true)
  has('approx false', (r) => r.approx === false)
  has('a count over 1', (r) => (r.count ?? 0) > 1)
  // compact behaviour
  has('a listed place with no kind and no access', (r, k) => k === 'listed' && !('kind' in r) && !('access' in r))
  has('a milestones place of grade II', (r, k) => k === 'milestones' && r.grade === 'II')
  has('a museums place with its own access', (r, k) => k === 'museums' && 'access' in r)
  has('a plaques place with no photos key', (r, k) => k === 'plaques' && !('photos' in r))
  has('a warmemorials place with a grade', (r, k) => k === 'warmemorials' && r.grade)
  has('a grid range', (r) => (r.grid ?? '').startsWith('Between'))
  has('a six-figure grid', (r) => /^[A-Z]{2} \d{3} \d{3}$/.test(r.grid ?? ''))
  has('the year "Listed 1951" form', (r) => String(r.year ?? '').startsWith('Listed'))
  has('odd years: under construction and 2017 onwards', (r) => ['under construction', '2017 onwards'].includes(r.year))
  has('a year like 99/99/9999 or c1990-1995', (r) => /^\d{2}\/\d{2}\/\d{4}$/.test(String(r.year ?? '')) || /^c\d{4}-\d{4}$/.test(String(r.year ?? '')))
  // geography
  has('longitude -5e-05 or close to zero', (r) => Math.abs(r.ll[1]) < 0.0001, 2)
  has('a place east of 1.7', (r) => r.ll[1] > 1.7)
  has('coordinates with 0 to 2 decimals', (r) => (String(r.ll[0]).split('.')[1] ?? '').length <= 2)
  has('Irish places', (r) => r.region === 'Ireland' || r.region === 'Northern Ireland', 2)

  test('DB-FIX-09 the geography extremes are in the fixture: 12 places in one grid cell and 6 on one identical point [REQ-15]', () => {
    const cells = new Map()
    const points = new Map()
    for (const { r } of rec1) {
      const lat5 = Math.round(r.ll[0] * 1e5)
      const lon5 = Math.round(r.ll[1] * 1e5)
      const c = Math.floor((lat5 - 4900000) / 1000) * 2048 + Math.floor((lon5 + 1100000) / 2000)
      cells.set(c, (cells.get(c) ?? 0) + 1)
      points.set(`${lat5},${lon5}`, (points.get(`${lat5},${lon5}`) ?? 0) + 1)
    }
    assert.ok(Math.max(...cells.values()) >= 12)
    assert.ok(Math.max(...points.values()) >= 6)
    const lats = rec1.map((x) => x.r.ll[0])
    const lons = rec1.map((x) => x.r.ll[1])
    assert.ok(Math.max(...lats) > 60 && Math.min(...lats) < 50.2 && Math.min(...lons) < -8 && Math.max(...lons) > 1.7)
  })

  test('DB-FIX-11 the duplicates are there: two same-name same-position pairs and an artwork that is also a listed building [REQ-15]', () => {
    const groups = new Map()
    for (const { key, r } of rec1) {
      const k = `${r.name.toLowerCase()}|${r.ll}`
      groups.set(k, [...(groups.get(k) ?? []), key])
    }
    const dup = [...groups.values()].filter((g) => g.length > 1)
    const within = dup.filter((g) => new Set(g).size < g.length)
    const across = dup.filter((g) => new Set(g).size > 1)
    assert.ok(within.length >= 2, `within layers: ${within.length}`)
    assert.ok(across.length >= 1, `across layers: ${across.length}`)
    assert.ok(dup.some((g) => g.includes('artwork') && g.includes('listed')))
    assert.ok(dup.some((g) => g.includes('artwork') && g.includes('writers')))
  })

  test('DB-FIX-12 photos shared by three places: one photo address appears under three places [REQ-15]', () => {
    const bySrc = new Map()
    for (const { r } of rec1) for (const p of photos(r)) bySrc.set(p.src, (bySrc.get(p.src) ?? new Set()).add(r.id))
    assert.ok([...bySrc.values()].some((s) => s.size >= 3))
  })
})
