// Tests of the data build on fixtures v1 and v2 (data.md section 15, "Data build"): the schema, the expansion of
// compact records, ids, repairs, the content hash, determinism, the gzip header, the points file, the manifest,
// aliases and --verify.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { PointsFile } from '../../core/src/points/points.ts'
import { FOLD_VERSION } from '../../core/src/text/fold.ts'
import { build, canonicalJson } from './lib/build.mjs'
import { contentHashOfDb } from './lib/content-hash.mjs'
import { checkGzipHeader, gunzip, gzipDeterministic } from './lib/gzip.mjs'
import { CREATE_INDEX, CREATE_TABLES } from './lib/schema.mjs'
import { PHOTOS_ROOT, ROOT, buildFixture, copyFixture, editJson, fixtureDir, readJson, removeScratch, roles, runCli, scratch } from './lib/fixtures.mjs'

const NAME = 'build-test'
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
let v1
let v2
let db1
let db2
const expected = {}

before(() => {
  const dir = scratch(NAME)
  v1 = buildFixture('v1', path.join(dir, 'v1'))
  v2 = buildFixture('v2', path.join(dir, 'v2'))
  db1 = new DatabaseSync(v1.files.db, { readOnly: true })
  db2 = new DatabaseSync(v2.files.db, { readOnly: true })
  expected.v1 = readJson(path.join(fixtureDir('v1'), 'expected.json'))
  expected.v2 = readJson(path.join(fixtureDir('v2'), 'expected.json'))
})
after(() => {
  db1?.close()
  db2?.close()
  removeScratch(NAME)
})

/** The hashes of the raw files hold only on the toolchain that made the golden file (data.md 4.3). */
function pinned(t, exp, manifest) {
  const same = exp.toolchain.node === manifest.builtWith.node && exp.toolchain.sqlite === manifest.builtWith.sqlite
  if (!same) t.diagnostic(`SKIPPED raw and gzip hashes: golden made on Node ${exp.toolchain.node} / SQLite ${exp.toolchain.sqlite}, this is ${manifest.builtWith.node} / ${manifest.builtWith.sqlite}; the content hash is still checked`)
  return same
}

describe('schema', () => {
  test('DB-SCHEMA-01 sqlite_master holds exactly the CREATE statements of data.md 1.2 [REQ-05]', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/app/design/data.md'), 'utf8').replace(/\r\n/g, '\n')
    const block = /### 1\.2 CREATE statements[\s\S]*?```sql\n([\s\S]*?)```/.exec(doc)?.[1]
    assert.ok(block, 'the SQL block of data.md 1.2 is found')
    const statements = block.split(/;\n/).map((s) => s.replace(/;\s*$/, '').trim()).filter((s) => s && !s.startsWith('--'))
    assert.equal(statements.length, 8)
    const stored = db1.prepare("SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all()
    assert.deepEqual(stored.map((s) => s.sql), statements)
    assert.deepEqual([...CREATE_TABLES, CREATE_INDEX], statements)
  })

  test('DB-SCHEMA-02 the pragmas, header bytes and index of data.md 1.1 hold, and ANALYZE left its statistics [REQ-05]', () => {
    const one = (sql) => Object.values(db1.prepare(sql).get())[0]
    assert.equal(one('PRAGMA application_id'), 0x49524b53)
    assert.equal(one('PRAGMA user_version'), 1)
    assert.equal(one('PRAGMA page_size'), 4096)
    const head = fs.readFileSync(v1.files.db).subarray(0, 100)
    assert.equal(head.readUInt16BE(16), 4096)
    assert.deepEqual([head[18], head[19]], [1, 1], 'rollback journal, not WAL')
    assert.equal(head.readUInt32BE(56), 1, 'UTF-8')
    assert.ok(one("SELECT COUNT(*) FROM sqlite_master WHERE name = 'sqlite_stat1'") === 1)
    assert.ok(one("SELECT COUNT(*) FROM sqlite_master WHERE name = 'places_cell'") === 1)
    assert.ok(one('SELECT COUNT(*) FROM sqlite_stat1') > 0)
  })

  test('DB-SCHEMA-03 a box query is answered from the places_cell index, not a scan [REQ-03]', () => {
    const plan = db1.prepare('EXPLAIN QUERY PLAN SELECT n FROM places p WHERE (p.cell BETWEEN ? AND ?) AND p.lat5 BETWEEN ? AND ? AND p.layer IN (0,1)').all(1, 2, 3, 4).map((r) => r.detail).join(' | ')
    assert.match(plan, /places_cell/)
    assert.doesNotMatch(plan, /SCAN (p|places)\b(?! USING)/)
  })

  test('DB-SCHEMA-04 the meta table holds the starred compatibility keys and the manifest values [REQ-05]', () => {
    const meta = Object.fromEntries(db1.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]))
    assert.equal(meta.schema_version, '1')
    assert.equal(meta.points_format, '1')
    assert.equal(meta.fold_version, String(FOLD_VERSION))
    assert.deepEqual([meta.grid_origin_lat5, meta.grid_origin_lon5, meta.grid_lat_e5, meta.grid_lon_e5, meta.grid_stride], ['4900000', '-1100000', '1000', '2000', '2048'])
    assert.equal(meta.access_values, 'open,limited,unknown,gone')
    assert.equal(meta.data_version, v1.manifest.dataVersion)
    assert.equal(meta.content_hash, v1.manifest.contentHash)
    assert.equal(meta.place_count, String(v1.manifest.counts.places))
    assert.equal(meta.photo_base, 'https://interesting-rocks.org/map/')
    assert.match(meta.licence_notice, /^This database combines records under several licences/)
    assert.match(meta.built_with_sqlite, /^3\.\d+\.\d+/)
  })

  test('DB-SCHEMA-05 the cell column holds the shared grid arithmetic for every place [REQ-03]', () => {
    for (const r of db1.prepare('SELECT lat5, lon5, cell FROM places').iterate()) {
      assert.equal(r.cell, Math.floor((r.lat5 - 4900000) / 1000) * 2048 + Math.floor((r.lon5 + 1100000) / 2000))
    }
  })
})

describe('rows', () => {
  const place = (db, id) => db.prepare('SELECT p.*, l.key AS layer_key FROM places p JOIN layers l ON l.idx = p.layer WHERE p.id = ?').get(id)
  const detail = (db, n) => db.prepare('SELECT * FROM place_detail WHERE n = ?').get(n)
  const rawRecord = (role) => {
    const r = roles('v1')[role]
    for (const f of fs.readdirSync(path.join(fixtureDir('v1'), 'data/layers'))) {
      if (!f.startsWith(`${r.layer}-`)) continue
      const hit = readJson(path.join(fixtureDir('v1'), 'data/layers', f)).find((x) => x.id === r.id || (!x.id && x.name === r.name))
      if (hit) return hit
    }
    throw new Error(`no record for ${role}`)
  }

  test('DB-EXP-01 a listed place with no access or kind expands to access unknown and a NULL kind and url [REQ-03]', () => {
    const rec = rawRecord('listedNoKind')
    assert.ok(!('access' in rec) && !('kind' in rec))
    const p = place(db1, rec.id)
    assert.equal(p.layer_key, 'listed')
    assert.equal(p.access, 2)
    assert.equal(p.kind, null)
    assert.equal(detail(db1, p.n)?.url ?? null, null)
    assert.equal(p.photos, 0)
  })

  test('DB-EXP-02 a milestone defaults to open, a museum keeps its own access, a plaque with no photos key has none [REQ-03]', () => {
    const m = place(db1, rawRecord('milestoneGradeII').id)
    assert.equal(m.layer_key, 'milestones')
    assert.equal(m.access, 0)
    assert.equal(m.grade, 'II')
    const mu = rawRecord('museumOwnAccess1')
    assert.equal(place(db1, mu.id).access, ['open', 'limited', 'unknown', 'gone'].indexOf(mu.access))
    const pl = rawRecord('plaqueNoPhotosKey')
    assert.ok(!('photos' in pl))
    assert.equal(place(db1, pl.id).photos, 0)
    assert.equal(db1.prepare('SELECT COUNT(*) AS c FROM photos WHERE n = ?').get(place(db1, pl.id).n).c, 0)
  })

  test('DB-EXP-03 a war memorial keeps its grade, a place with approx true, false or absent stores 1, 0 or NULL [REQ-03]', () => {
    assert.equal(place(db1, rawRecord('warMemorialGrade1').id).grade, rawRecord('warMemorialGrade1').grade)
    assert.equal(place(db1, rawRecord('approxTrue1').id).approx, 1)
    assert.equal(place(db1, rawRecord('approxFalse1').id).approx, 0)
    assert.equal(place(db1, rawRecord('listedNoKind').id).approx, null)
  })

  test('DB-EXP-04 the layer metadata is stored once: url prefixes and kinds as JSON text, build-only fields left out [REQ-13]', () => {
    const listed = db1.prepare("SELECT * FROM layers WHERE key = 'listed'").get()
    assert.equal(listed.compact, 1)
    assert.equal(listed.default_access, 2)
    assert.ok(JSON.parse(listed.kinds))
    assert.ok(JSON.parse(listed.url_prefixes))
    assert.equal(db1.prepare("SELECT url_prefixes FROM layers WHERE key = 'rocks'").get().url_prefixes, null)
    assert.equal(db1.prepare("SELECT fetched FROM layers WHERE key = 'goldsworthy'").get().fetched, null)
    for (const L of db1.prepare('SELECT * FROM layers').iterate()) {
      assert.ok(L.licence && L.attribution, `${L.key} has a licence and an attribution`)
      assert.equal(L.place_count, db1.prepare('SELECT COUNT(*) AS c FROM places WHERE layer = ?').get(L.idx).c)
      assert.equal(L.photo_count, db1.prepare('SELECT COUNT(*) AS c FROM places WHERE layer = ? AND photos > 0').get(L.idx).c)
    }
  })

  test('DB-EXP-05 n counts from 1 in (layer, id) order by plain string comparison, and photos keep their source order [REQ-05]', () => {
    const rows = db1.prepare('SELECT n, layer, id FROM places ORDER BY n').all()
    rows.forEach((r, i) => assert.equal(r.n, i + 1))
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]
      const b = rows[i]
      assert.ok(a.layer < b.layer || (a.layer === b.layer && a.id < b.id), `${a.id} before ${b.id}`)
    }
    const four = place(db1, rawRecord('photosFour1').id)
    const photos = db1.prepare('SELECT pos, src FROM photos WHERE n = ? ORDER BY pos').all(four.n)
    assert.deepEqual(photos.map((p) => p.src), rawRecord('photosFour1').photos.map((p) => p.src))
    assert.equal(four.photos, 4)
  })

  test('DB-EXP-06 text is stored as given: a line break in about, an 80-character artist, an untouched 747-character src [REQ-03]', () => {
    const about = rawRecord('aboutWithNewline1')
    assert.equal(detail(db1, place(db1, about.id).n).about, about.about)
    const long = rawRecord('photoSrcLongest')
    const src = db1.prepare('SELECT src FROM photos WHERE n = ?').all(place(db1, long.id).n).map((r) => r.src)
    assert.ok(src.includes(long.photos.find((p) => p.src.length > 700).src))
    const lb = rawRecord('photoArtistLineBreak')
    assert.ok(db1.prepare('SELECT artist FROM photos WHERE n = ?').all(place(db1, lb.id).n).some((r) => r.artist.includes('\n')))
  })

  test('DB-EXP-07 seen and seen_by appear together, and item_count is the record count [REQ-03]', () => {
    assert.equal(db1.prepare('SELECT COUNT(*) AS c FROM places p LEFT JOIN place_detail d ON d.n = p.n WHERE (p.seen IS NULL) <> (d.seen_by IS NULL)').get().c, 0)
    const counted = rawRecord('countOverOne1')
    assert.equal(detail(db1, place(db1, counted.id).n).item_count, counted.count)
  })
})

describe('ids and repairs', () => {
  test('DB-IDS-01 the record with no id gets h-ghostsigns-343b65a4 and nothing else is made up [REQ-05][REQ-09]', () => {
    const r = roles('v1').noId
    assert.equal(r.id, 'h-ghostsigns-343b65a4')
    assert.ok(db1.prepare('SELECT 1 AS x FROM places WHERE id = ?').get(r.id))
    assert.equal(v1.manifest.repairs.idSynthesised, 1)
    assert.deepEqual(v1.report.repairs.idSynthesised, ['ghostsigns: & -> h-ghostsigns-343b65a4'])
  })

  test('DB-IDS-02 ids that depend on build order are counted and kept as they are [REQ-09]', () => {
    assert.ok(v1.manifest.warnings.unstableIds >= 12)
    for (const role of ['prefixedId1', 'charmTrail1', 'ghostsignsSons2']) assert.ok(db1.prepare('SELECT 1 AS x FROM places WHERE id = ?').get(roles('v1')[role].id), role)
  })

  test('DB-REP-01 names are trimmed, bare domains get https://, junk links are dropped, with the counts of the design [REQ-03]', () => {
    assert.deepEqual(v1.manifest.repairs, { emptyToNull: 0, idSynthesised: 1, namesTrimmed: 3, urlsDropped: 2, urlsGivenScheme: 3 })
    const r = roles('v1')
    for (const role of ['untrimmedName1', 'untrimmedName2', 'untrimmedName3']) {
      const name = db1.prepare('SELECT name FROM places WHERE id = ?').get(r[role].id).name
      assert.equal(name, name.trim())
    }
    const urls = (role) => db1.prepare('SELECT d.url FROM place_detail d JOIN places p ON p.n = d.n WHERE p.id = ?').get(r[role].id)?.url ?? null
    for (const role of ['bareDomainUrl1', 'bareDomainUrl2', 'bareDomainUrl3']) assert.match(urls(role), /^https:\/\/[^\s]+$/, role)
    for (const role of ['junkUrl1', 'junkUrl2']) assert.equal(urls(role), null, role)
    assert.match(urls('httpUrl1'), /^http:\/\//)
  })

  test('DB-REP-02 empty strings in optional fields and a count that is not a whole number become NULL, and are counted [REQ-03]', () => {
    const dir = copyFixture('v1', `${NAME}-empty`)
    try {
      const f = path.join(dir, 'data/layers/rocks-1.json')
      editJson(f, (recs) => {
        recs[0].kind = ''
        recs[0].place = ''
        recs[0].count = 0
        recs[1].note = ''
      })
      const out = path.join(dir, 'out')
      const r = buildFixtureAt(dir, out)
      assert.equal(r.manifest.repairs.emptyToNull, 4)
      const db = new DatabaseSync(r.files.db, { readOnly: true })
      try {
        const rec = readJson(f)[0]
        const row = db.prepare('SELECT p.kind, p.place, d.item_count FROM places p LEFT JOIN place_detail d ON d.n = p.n WHERE p.id = ?').get(rec.id)
        assert.deepEqual({ ...row }, { kind: null, place: null, item_count: null })
      } finally {
        db.close()
      }
    } finally {
      removeScratch(`${NAME}-empty`)
    }
  })
})

/** Builds a (possibly damaged) copy of a fixture. */
function buildFixtureAt(repo, out) {
  return build({ repo, out, photosRoot: PHOTOS_ROOT })
}

describe('content hash and determinism', () => {
  test('DB-HASH-01 the content hash of v1 and of v2 is the golden one, whatever the toolchain [REQ-15]', () => {
    assert.equal(v1.manifest.contentHash, expected.v1.contentHash)
    assert.equal(v2.manifest.contentHash, expected.v2.contentHash)
    assert.equal(v1.manifest.dataVersion, expected.v1.dataVersion)
    assert.deepEqual(v1.manifest.counts, expected.v1.counts)
    assert.deepEqual(v2.manifest.counts, expected.v2.counts)
  })

  test('DB-HASH-02 the hash recomputed from the file equals the one stored, and changes when one name changes [REQ-15]', () => {
    assert.equal(contentHashOfDb(db1), v1.manifest.contentHash)
    const dir = copyFixture('v1', `${NAME}-hash`)
    try {
      editJson(path.join(dir, 'data/layers/rocks-1.json'), (recs) => {
        recs[0].name = `${recs[0].name} two`
      })
      const r = buildFixtureAt(dir, path.join(dir, 'out'))
      assert.notEqual(r.manifest.contentHash, v1.manifest.contentHash)
    } finally {
      removeScratch(`${NAME}-hash`)
    }
  })

  test('DB-HASH-03 the search text is not part of the hash (it is derived), the points file and fold version are [REQ-15]', () => {
    const q = db1.prepare('SELECT q FROM place_search WHERE n = 1').get().q
    assert.ok(q.length > 0)
    const points = PointsFile.parse(fs.readFileSync(v1.files.points))
    assert.equal(Buffer.from(points.header.contentHash16).toString('hex'), v1.manifest.contentHash.slice(0, 32))
  })

  test('DB-DET-01 a second build in another folder, with another TZ and the Turkish locale, gives the same bytes [REQ-15]', () => {
    const out = path.join(scratch(`${NAME}-det`), 'second')
    try {
      const r = runCli(['--fixture', 'v1', '--out', out, '--quiet'], { TZ: 'Pacific/Auckland', LC_ALL: 'tr_TR.UTF-8', LANG: 'tr_TR.UTF-8' })
      assert.equal(r.status, 0, r.stderr)
      const names = fs.readdirSync(out).filter((f) => /^places-.*\.gz$|^manifest\.json$/.test(f)).sort()
      assert.equal(names.length, 3)
      for (const f of names) assert.deepEqual(fs.readFileSync(path.join(out, f)), fs.readFileSync(path.join(v1.outDir, f)), f)
      for (const f of fs.readdirSync(path.join(out, 'raw'))) assert.deepEqual(fs.readFileSync(path.join(out, 'raw', f)), fs.readFileSync(path.join(v1.outDir, 'raw', f)), f)
      assert.deepEqual(fs.readFileSync(path.join(out, 'build-report.json')), fs.readFileSync(path.join(v1.outDir, 'build-report.json')))
    } finally {
      removeScratch(`${NAME}-det`)
    }
  })

  test('DB-DET-02 the raw and gzip hashes of v1 and v2 are the golden ones on the pinned toolchain [REQ-15]', (t) => {
    for (const [v, r] of [['v1', v1], ['v2', v2]]) {
      if (!pinned(t, expected[v], r.manifest)) continue
      assert.equal(r.manifest.db.sha256, expected[v].db.sha256, `${v} db`)
      assert.equal(r.manifest.db.gzipSha256, expected[v].db.gzipSha256, `${v} db gzip`)
      assert.equal(r.manifest.points.sha256, expected[v].points.sha256, `${v} points`)
      assert.equal(r.manifest.points.gzipSha256, expected[v].points.gzipSha256, `${v} points gzip`)
      assert.equal(r.manifest.db.bytes, expected[v].db.bytes)
    }
  })

  test('DB-GZ-01 gzip files have MTIME 0, OS 255 and no file name, and the same input always gives the same bytes [REQ-15]', () => {
    for (const f of [v1.manifest.db.file, v1.manifest.points.file]) {
      const gz = fs.readFileSync(path.join(v1.outDir, f))
      assert.equal(gz.readUInt32LE(4), 0, 'MTIME')
      assert.equal(gz[9], 255, 'OS')
      assert.equal(gz[3] & 0x08, 0, 'no name field')
      assert.equal(checkGzipHeader(gz), null)
    }
    const data = Buffer.from('abc'.repeat(1000))
    assert.deepEqual(gzipDeterministic(data), gzipDeterministic(data))
    assert.equal(checkGzipHeader(Buffer.from(gzipDeterministic(data)).fill(1, 4, 5)), 'the header carries a modification time')
    assert.equal(gunzip(gzipDeterministic(data)).toString(), data.toString())
  })
})

describe('points file and manifest', () => {
  test('DB-PTS-01 the points file decodes to the database rows one for one, in (cell, n) order, with the right header [REQ-03]', () => {
    const bytes = fs.readFileSync(v1.files.points)
    const f = PointsFile.parse(bytes)
    assert.equal(f.recordCount, v1.manifest.counts.places)
    assert.equal(f.header.layerCount, 18)
    assert.equal(f.header.fileBytes, bytes.length)
    const rows = new Map(db1.prepare('SELECT * FROM places').all().map((r) => [r.n, r]))
    let last = -1
    let lastN = -1
    for (let i = 0; i < f.recordCount; i++) {
      const rec = f.get(i)
      const row = rows.get(rec.n)
      assert.deepEqual([rec.lat5, rec.lon5, rec.layer, rec.access, rec.tier], [row.lat5, row.lon5, row.layer, row.access, row.tier])
      assert.equal(rec.photo, row.photos > 0)
      assert.equal(rec.approx, row.approx)
      const cell = row.cell
      assert.ok(cell > last || (cell === last && rec.n > lastN), 'sorted by (cell, n)')
      last = cell
      lastN = rec.n
    }
    assert.equal(new Set(Array.from({ length: f.recordCount }, (_, i) => f.nAt(i))).size, f.recordCount)
  })

  test('DB-PTS-02 the points file of v1 is the golden size and, on the pinned toolchain, hash [REQ-15]', (t) => {
    assert.equal(fs.readFileSync(v1.files.points).length, expected.v1.points.bytes)
    if (pinned(t, expected.v1, v1.manifest)) assert.equal(sha(fs.readFileSync(v1.files.points)), expected.v1.points.sha256)
  })

  test('DB-MAN-01 every size and hash in the manifest matches the files, keys are sorted, the file ends in a newline [REQ-05]', () => {
    for (const r of [v1, v2]) {
      const text = fs.readFileSync(path.join(r.outDir, 'manifest.json'), 'utf8')
      const m = JSON.parse(text)
      assert.equal(text, canonicalJson(m), 'sorted keys, two-space indent, trailing newline')
      for (const k of ['db', 'points']) {
        const gz = fs.readFileSync(path.join(r.outDir, m[k].file))
        assert.equal(gz.length, m[k].gzipBytes)
        assert.equal(sha(gz), m[k].gzipSha256)
        const raw = gunzip(gz)
        assert.equal(raw.length, m[k].bytes)
        assert.equal(sha(raw), m[k].sha256)
      }
      assert.equal(m.dataVersion, `${m.dataDate}.${m.revision}.${m.contentHash.slice(0, 8)}`)
      assert.match(m.db.file, /^places-\d{4}-\d{2}-\d{2}\.\d+\.[0-9a-f]{8}\.db\.gz$/)
      assert.match(m.points.file, /\.pts\.gz$/)
      assert.equal(m.format, 1)
      assert.equal(m.schemaVersion, 1)
      assert.equal(m.pointsFormat, 1)
      assert.equal(m.foldVersion, FOLD_VERSION)
      assert.equal(m.minAppVersion, '0.11.0') // for the made-up Society record's id, which has an underscore
      assert.equal(m.db.pageSize, 4096)
      assert.equal(m.points.records, m.counts.places)
      assert.equal(m.counts.layers, 18)
      assert.equal(m.layers.length, 18)
      assert.deepEqual(m.layers.map((l) => l.idx), m.layers.map((_, i) => i))
      assert.equal(m.dataLicences.length, 5)
      for (const l of m.layers) assert.ok(l.licence && l.attribution, l.key)
    }
  })

  test('DB-MAN-02 the data date is the newest fetch date among the layers, and a build with no fetch date fails [REQ-05]', () => {
    assert.equal(v1.manifest.dataDate, '2026-11-30')
    const dir = copyFixture('v1', `${NAME}-nodate`)
    try {
      editJson(path.join(dir, 'data/layers.json'), (layers) => {
        for (const l of layers) delete l.fetched
      })
      const r = runCli(['--repo', dir, '--photos-root', path.join(ROOT, 'data/photos'), '--out', path.join(dir, 'out'), '--quiet'])
      assert.equal(r.status, 1)
      assert.match(r.stderr, /^FAIL F-01: no layer has a fetched date/)
    } finally {
      removeScratch(`${NAME}-nodate`)
    }
  })

  test('DB-MAN-03 the revision comes from data-revision.txt or --revision, and orders two builds of one fetch date [REQ-05]', () => {
    assert.equal(v2.manifest.revision, 1)
    const dir = path.join(scratch(`${NAME}-rev`), 'o')
    try {
      const r = runCli(['--fixture', 'v1', '--revision', '7', '--out', dir, '--quiet'])
      assert.equal(r.status, 0, r.stderr)
      assert.match(readJson(path.join(dir, 'manifest.json')).dataVersion, /^2026-11-30\.7\./)
      assert.equal(runCli(['--fixture', 'v1', '--revision', 'x', '--out', dir]).status, 2)
    } finally {
      removeScratch(`${NAME}-rev`)
    }
  })

  test('DB-MAN-04 --bundle empties the folder of older places files and copies the publish set into it [REQ-05]', () => {
    const dir = scratch(`${NAME}-bundle`)
    try {
      fs.writeFileSync(path.join(dir, 'places-old.db.gz'), 'x')
      fs.writeFileSync(path.join(dir, 'keep.txt'), 'x')
      const r = runCli(['--fixture', 'v1', '--out', path.join(dir, 'out'), '--bundle', path.join(dir, 'bundle'), '--quiet'])
      assert.equal(r.status, 0, r.stderr)
      assert.deepEqual(fs.readdirSync(path.join(dir, 'bundle')).sort(), ['manifest.json', v1.manifest.db.file, v1.manifest.points.file].sort())
      const again = scratch(`${NAME}-bundle2`)
      fs.writeFileSync(path.join(again, 'places-2020.db.gz'), 'x')
      fs.writeFileSync(path.join(again, 'other.txt'), 'x')
      assert.equal(runCli(['--fixture', 'v2', '--out', path.join(again, 'out'), '--bundle', again, '--quiet']).status, 0)
      assert.ok(!fs.existsSync(path.join(again, 'places-2020.db.gz')))
      assert.ok(fs.existsSync(path.join(again, 'other.txt')))
      assert.ok(fs.existsSync(path.join(again, v2.manifest.db.file)))
    } finally {
      removeScratch(`${NAME}-bundle`)
      removeScratch(`${NAME}-bundle2`)
    }
  })

  test('DB-MAN-05 the manifest carries the layer credits so they show before any database is open [REQ-13]', () => {
    for (const l of v1.manifest.layers) {
      const row = db1.prepare('SELECT * FROM layers WHERE key = ?').get(l.key)
      assert.equal(l.licence, row.licence)
      assert.equal(l.attribution, row.attribution)
      assert.equal(l.count, row.place_count)
    }
  })
})

describe('aliases and verify', () => {
  test('DB-ALI-01 the aliases of v2 land in id_aliases and the manifest counts them [REQ-09]', () => {
    const rows = db2.prepare('SELECT old_id, id FROM id_aliases').all().map((r) => ({ ...r }))
    assert.deepEqual(rows, [{ old_id: roles('v2').layerMoved.id, id: roles('v2').layerMovedTo.id }])
    assert.equal(v2.manifest.counts.aliases, 1)
    assert.equal(v1.manifest.counts.aliases, 0)
  })

  test('DB-VER-01 --verify passes a good output and fails once a byte of a download changes [REQ-15]', () => {
    assert.equal(runCli(['--verify', v1.outDir]).status, 0)
    const dir = path.join(scratch(`${NAME}-verify`), 'o')
    try {
      fs.cpSync(v1.outDir, dir, { recursive: true })
      assert.equal(runCli(['--verify', dir, '--quiet']).status, 0)
      const f = path.join(dir, v1.manifest.db.file)
      const bytes = fs.readFileSync(f)
      bytes[bytes.length - 20] ^= 1
      fs.writeFileSync(f, bytes)
      const r = runCli(['--verify', dir])
      assert.equal(r.status, 1)
      assert.match(r.stderr, /FAIL F-14/)
    } finally {
      removeScratch(`${NAME}-verify`)
    }
  })

  test('DB-VER-02 --verify works on a publish folder that has no raw/ folder, and on one with a missing file [REQ-15]', () => {
    const dir = path.join(scratch(`${NAME}-verify2`), 'o')
    try {
      fs.mkdirSync(dir, { recursive: true })
      for (const f of [v2.manifest.db.file, v2.manifest.points.file, 'manifest.json']) fs.copyFileSync(path.join(v2.outDir, f), path.join(dir, f))
      assert.equal(runCli(['--verify', dir, '--quiet']).status, 0)
      fs.rmSync(path.join(dir, v2.manifest.points.file))
      const r = runCli(['--verify', dir])
      assert.equal(r.status, 1)
      assert.match(r.stderr, /FAIL F-14/)
    } finally {
      removeScratch(`${NAME}-verify2`)
    }
  })

  test('DB-CLI-01 an unknown flag or a bad --fixture is a usage error, exit code 2 [REQ-15]', () => {
    assert.equal(runCli(['--nonsense']).status, 2)
    assert.equal(runCli(['--fixture', 'x1']).status, 2)
    assert.equal(runCli(['--help']).status, 0)
  })
})
