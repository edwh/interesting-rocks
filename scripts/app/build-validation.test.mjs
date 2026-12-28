// A mutated copy of the fixture for every fail rule of data.md 4.5: the build exits 1 and the first line names the
// rule (F-01 to F-16), the repairs are counted, and a threshold rule passes once with --accept.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { verifyOutput } from './lib/verify.mjs'
import { gzipDeterministic } from './lib/gzip.mjs'
import { readFixtureRepo, writeFixtureRepo } from './lib/fixture-io.mjs'
import { PHOTOS_ROOT, buildFixture, copyFixture, editJson, fixtureDir, readJson, removeScratch, roles, runCli, scratch } from './lib/fixtures.mjs'
import crypto from 'node:crypto'

const NAME = 'validation-test'
let serial = 0

/** Copies the fixture, lets `mutate(dir)` damage it, builds it, and returns the command line's result and the folder. */
function attempt(mutate, { fixture = 'v1', args = [] } = {}) {
  const name = `${NAME}-${serial++}`
  const dir = copyFixture(fixture, name)
  mutate(dir)
  const out = path.join(dir, 'out')
  const r = runCli(['--repo', dir, '--photos-root', PHOTOS_ROOT, '--out', out, ...args])
  return { ...r, dir, out, name }
}

/** The build must stop with exit 1 and a first line that starts with the rule's id. */
function fails(rule, mutate, opts, message) {
  const r = attempt(mutate, opts)
  try {
    assert.equal(r.status, 1, `exit code (stderr: ${r.stderr})`)
    assert.ok(r.stderr.startsWith(`FAIL ${rule}:`), `first line is ${r.stderr.split('\n')[0]}`)
    if (message) assert.match(r.stderr, message)
    assert.ok(!fs.existsSync(path.join(r.out, 'manifest.json')), 'no manifest is left after a failure')
  } finally {
    removeScratch(r.name)
  }
}

function passes(mutate, opts) {
  const r = attempt(mutate, opts)
  try {
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(fs.readFileSync(path.join(r.out, 'manifest.json'), 'utf8'))
  } finally {
    removeScratch(r.name)
  }
}

// A mutation changes the parsed file in place; what it returns is ignored.
const edit = (file, fn) => (dir) => editJson(file(dir), (d) => {
  fn(d)
})
const recs = (file, fn) => edit((dir) => path.join(dir, 'data/layers', file), fn)
const layers = (fn) => edit((dir) => path.join(dir, 'data/layers.json'), fn)
const long = (n) => 'x'.repeat(n)

after(() => removeScratch(NAME))

describe('the build and its fail rules', () => {
  test('DB-VAL-00 an unmodified copy of the fixture builds, so the failures below are caused by their mutation [REQ-15]', () => {
    const m = passes(() => {})
    assert.equal(m.counts.places, 267)
  })

  test('DB-VAL-F01 layers.json problems: a missing credit, a repeated or ill-formed key, broken JSON [REQ-15]', () => {
    fails('F-01', layers((l) => delete l[0].attribution), {}, /attribution/)
    fails('F-01', layers((l) => (l[0].licence = '  ')), {}, /licence/)
    fails('F-01', layers((l) => (l[1].key = l[0].key)), {}, /twice/)
    fails('F-01', layers((l) => (l[1].key = 'Rocks')), {}, /key/)
    fails('F-01', layers((l) => (l[1].key = 'rocks1')), {}, /key/)
    fails('F-01', (dir) => fs.writeFileSync(path.join(dir, 'data/layers.json'), '[{'), {}, /JSON/)
    fails('F-01', layers((l) => (l[0].urls = [1])), {}, /urls/)
    fails('F-01', (dir) => fs.writeFileSync(path.join(dir, 'data/layers.json'), '[]'), {}, /non-empty/)
  })

  test('DB-VAL-F02 files and counts: a listed file missing, a file not listed, a count or photo total that disagrees [REQ-15]', () => {
    fails('F-02', (dir) => fs.rmSync(path.join(dir, 'data/layers/rocks-2.json')), {}, /rocks-2/)
    fails('F-02', (dir) => fs.writeFileSync(path.join(dir, 'data/layers/stray-1.json'), '[]'), {}, /stray-1.*not listed/)
    fails('F-02', layers((l) => (l[0].files[0].count += 1)), {}, /layers.json says/)
    fails('F-02', layers((l) => (l[0].count += 1)), {}, /count/)
    fails('F-02', layers((l) => (l[0].photos += 1)), {}, /photos is/)
    fails('F-02', recs('rocks-1.json', (r) => r.pop()), {}, /layers.json says/)
  })

  test('DB-VAL-F03 a name that is empty or over 400 characters, a position outside the bounds or with six decimals [REQ-15]', () => {
    fails('F-03', recs('rocks-1.json', (r) => (r[0].name = '   ')), {}, /empty/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].name = long(401))), {}, /401/)
    fails('F-03', recs('rocks-1.json', (r) => delete r[0].name), {}, /name/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].ll = [49.79999, -3])), {}, /outside/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].ll = [61.00001, -3])), {}, /outside/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].ll = [55, -10.70001])), {}, /outside/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].ll = [55, 2.00001])), {}, /outside/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].ll = [55.123456, -3])), {}, /decimals/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].ll = [55])), {}, /two finite/)
    fails('F-03', recs('rocks-1.json', (r) => (r[0].ll = ['55', '-3'])), {}, /two finite/)
    assert.equal(passes(recs('rocks-1.json', (r) => (r[0].name = long(400)))).counts.places, 267)
    assert.equal(passes(recs('rocks-1.json', (r) => (r[0].ll = [49.8, -10.7]))).counts.places, 267)
  })

  test('DB-VAL-F04 ids: a repeat in a layer or across layers, a bad shape, too long, and a sixth made-up id [REQ-05][REQ-09]', () => {
    fails('F-04', recs('rocks-1.json', (r) => (r[1].id = r[0].id)), {}, /not unique/)
    fails('F-04', recs('rocks-1.json', (r) => (r[0].id = roles('v1').moved20.id)), {}, /not unique/)
    fails('F-04', recs('rocks-1.json', (r) => (r[0].id = 'Upper-Case')), {}, /does not match/)
    fails('F-04', recs('rocks-1.json', (r) => (r[0].id = '-leading-dash')), {}, /does not match/)
    fails('F-04', recs('rocks-1.json', (r) => (r[0].id = 'has space')), {}, /does not match/)
    fails('F-04', recs('rocks-1.json', (r) => (r[0].id = 'a'.repeat(81))), {}, /does not match/)
    fails('F-04', recs('rocks-1.json', (r) => (r[0].id = 12)), {}, /not a string/)
    assert.equal(passes(recs('rocks-1.json', (r) => (r[0].id = 'a'.repeat(80)))).counts.places, 267)
    const stripIds = (n) => recs('rocks-1.json', (r) => r.slice(0, n).forEach((x) => delete x.id))
    // the one record with no id already counts: four more make five, a fifth more make six
    assert.equal(passes(stripIds(4)).repairs.idSynthesised, 5)
    fails('F-04', stripIds(5), {}, /6 ids had to be made up/)
  })

  test('DB-VAL-F05 access, tier and the default access of a layer must be valid [REQ-03]', () => {
    fails('F-05', recs('rocks-1.json', (r) => (r[0].access = 'maybe')), {}, /access/)
    fails('F-05', recs('rocks-1.json', (r) => (r[0].access = 'Open')), {}, /access/)
    fails('F-05', recs('rocks-1.json', (r) => (r[0].tier = 2)), {}, /tier 2/)
    fails('F-05', layers((l) => (l[0].defaultAccess = 'sometimes')), {}, /defaultAccess/)
    fails('F-05', layers((l) => (l[0].files[0].tier = 3)), {}, /tier 3/)
  })

  test('DB-VAL-F06 a link that is neither an address nor repairable fails; a bare domain is repaired, junk dropped [REQ-03]', () => {
    fails('F-06', recs('rocks-1.json', (r) => (r[0].url = 'http://exa mple.com')), {}, /not an http/)
    fails('F-06', recs('rocks-1.json', (r) => (r[0].url = 'https://')), {}, /not an http/)
    const m = passes(recs('rocks-1.json', (r) => (r[0].url = 'example.org/path')))
    assert.ok(m.repairs.urlsGivenScheme >= 4)
    assert.ok(passes(recs('rocks-1.json', (r) => (r[0].url = 'website'))).repairs.urlsDropped >= 3)
  })

  test('DB-VAL-F07 photos: every field, a free licence, an author for CC BY, an https address or a file that exists [REQ-13]', () => {
    const withPhoto = (fn) => recs('goldsworthy-1.json', (r) => fn(r.find((x) => (x.photos ?? []).length > 0).photos[0]))
    fails('F-07', withPhoto((p) => delete p.artist), {}, /no artist/)
    fails('F-07', withPhoto((p) => (p.page = '')), {}, /no page/)
    fails('F-07', withPhoto((p) => delete p.license), {}, /no license/)
    fails('F-07', withPhoto((p) => (p.license = 'CC BY-NC 2.0')), {}, /free licence/)
    fails('F-07', withPhoto((p) => (p.license = 'All rights reserved')), {}, /free licence/)
    assert.equal(passes(withPhoto((p) => (p.license = 'CC BY-SA 4.0 '))).counts.places, 267, 'a trailing space in the licence is ignored by the test')
  })

  test('DB-VAL-F07b a CC BY photo by Unknown, a page that is not https, a relative src that is missing or ill-formed [REQ-13]', () => {
    const withPhoto = (fn) => recs('goldsworthy-1.json', (r) => fn(r.find((x) => (x.photos ?? []).length > 0).photos[0]))
    fails('F-07', withPhoto((p) => ((p.license = 'CC BY 2.0'), (p.artist = 'Unknown'))), {}, /no named author/)
    fails('F-07', withPhoto((p) => (p.page = 'http://example.org/x')), {}, /https/)
    fails('F-07', withPhoto((p) => (p.src = 'data/photos/geograph/0000001.jpg')), {}, /does not exist/)
    fails('F-07', withPhoto((p) => (p.src = 'photos/1.jpg')), {}, /neither https/)
    fails('F-07', withPhoto((p) => (p.src = 'data/photos/../../etc/1.jpg')), {}, /neither https/)
    fails('F-07', recs('goldsworthy-1.json', (r) => (r[0].photos = 'x')), {}, /must be a list/)
    const ok = passes(withPhoto((p) => ((p.license = 'CC0'), (p.artist = 'Unknown'))))
    assert.equal(ok.counts.places, 267, 'Unknown is only refused for CC BY')
  })

  test('DB-VAL-F08 seen and seenBy come together, seenBy photo needs a photo of that date, and both have a shape [REQ-03]', () => {
    const bare = (r) => r.find((x) => !x.seen && !x.seenBy && !(x.photos ?? []).some((p) => p.date === '2020-01-01'))
    fails('F-08', recs('rocks-1.json', (r) => (bare(r).seen = '2020')), {}, /together/)
    fails('F-08', recs('rocks-1.json', (r) => (bare(r).seenBy = 'photo')), {}, /together/)
    fails('F-08', recs('rocks-1.json', (r) => Object.assign(bare(r), { seen: '2020-01-01', seenBy: 'photo' })), {}, /no photo is dated/)
    fails('F-08', recs('rocks-1.json', (r) => Object.assign(bare(r), { seen: '2020-1-1', seenBy: 'osm node 1' })), {}, /YYYY/)
    fails('F-08', recs('rocks-1.json', (r) => Object.assign(bare(r), { seen: '2020', seenBy: 'a friend' })), {}, /seenBy/)
    assert.equal(passes(recs('rocks-1.json', (r) => Object.assign(bare(r), { seen: '2020', seenBy: 'osm way 12' }))).counts.places, 267)
  })

  test('DB-VAL-F09 control characters are refused except a line break in about, note and a photo artist; about has a limit [REQ-03]', () => {
    fails('F-09', recs('rocks-1.json', (r) => (r[0].name = 'bad\u0007name')), {}, /control/)
    fails('F-09', recs('rocks-1.json', (r) => (r[0].name = 'two\nlines')), {}, /control/)
    fails('F-09', recs('rocks-1.json', (r) => (r[0].kind = 'a\tb')), {}, /control/)
    fails('F-09', recs('rocks-1.json', (r) => (r[0].about = 'a\u0000b')), {}, /control/)
    fails('F-09', recs('rocks-1.json', (r) => (r[0].about = long(4001))), {}, /4001/)
    fails('F-09', recs('rocks-1.json', (r) => (r[0].place = 'near\u001fhere')), {}, /control/)
    assert.equal(passes(recs('rocks-1.json', (r) => ((r[0].about = `${long(3990)}\nok`), (r[0].note = 'a\nb')))).counts.places, 267)
  })

  test('DB-VAL-F10 the alias file: not an object, an old id still in the data, a new id that is missing, a chain [REQ-09]', () => {
    const write = (obj) => (dir) => fs.writeFileSync(path.join(dir, 'scripts/layers/id-aliases.json'), JSON.stringify(obj))
    const r = roles('v2')
    const existing = r.angelOfTheNorth?.id ?? 'angel-of-the-north'
    fails('F-10', write([]), { fixture: 'v2' }, /object/)
    fails('F-10', write('x'), { fixture: 'v2' }, /object/)
    fails('F-10', write({ [existing]: r.layerMovedTo.id }), { fixture: 'v2' }, /still exists/)
    fails('F-10', write({ [r.layerMoved.id]: 'no-such-place' }), { fixture: 'v2' }, /not in the data/)
    fails('F-10', write({ [r.layerMoved.id]: 5 }), { fixture: 'v2' }, /must be text/)
    fails('F-10', write({ [r.layerMoved.id]: r.removedAlone.id }), { fixture: 'v2' }, /not in the data/)
    fails('F-10', write({ [r.layerMoved.id]: r.layerMovedTo.id, [r.layerMovedTo.id]: r.added1.id }), { fixture: 'v2' }, /chain|still exists/)
    fails('F-10', (dir) => fs.writeFileSync(path.join(dir, 'scripts/layers/id-aliases.json'), '{'), { fixture: 'v2' }, /JSON/)
    assert.equal(passes(write({}), { fixture: 'v2' }).counts.aliases, 0)
    assert.equal(passes(() => {}, { fixture: 'v2' }).counts.aliases, 1)
  })
})

describe('the checks on the output (F-11 to F-15)', () => {
  let good

  before(() => {
    good = buildFixture('v1', path.join(scratch(`${NAME}-good`), 'o'))
  })
  after(() => removeScratch(`${NAME}-good`))

  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')

  /** Copies the good output, changes the raw database or points file, and makes the manifest agree with the new bytes. */
  function tamper({ db, bytes, points, manifest }) {
    const dir = path.join(scratch(`${NAME}-t${serial++}`), 'o')
    fs.cpSync(good.outDir, dir, { recursive: true })
    const m = readJson(path.join(dir, 'manifest.json'))
    const dbRaw = path.join(dir, 'raw', m.db.file.replace(/\.gz$/, ''))
    const ptsRaw = path.join(dir, 'raw', m.points.file.replace(/\.gz$/, ''))
    const repack = (rawPath, entry, buf) => {
      fs.writeFileSync(rawPath, buf)
      const gz = gzipDeterministic(buf)
      fs.writeFileSync(path.join(dir, entry.file), gz)
      Object.assign(entry, { bytes: buf.length, sha256: sha(buf), gzipBytes: gz.length, gzipSha256: sha(gz) })
    }
    if (db) {
      const handle = new DatabaseSync(dbRaw)
      handle.exec('PRAGMA foreign_keys = OFF')
      db(handle)
      handle.close()
    }
    if (db || bytes) {
      const buf = fs.readFileSync(dbRaw)
      if (bytes) bytes(buf)
      repack(dbRaw, m.db, buf)
    }
    if (points) {
      const buf = fs.readFileSync(ptsRaw)
      points(buf)
      repack(ptsRaw, m.points, buf)
    }
    if (manifest) manifest(m)
    fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(m, null, 2)}\n`)
    return dir
  }

  const rules = (dir) => verifyOutput(dir)
  const has = (failures, rule, re) => assert.ok(failures.some((f) => f.rule === rule && re.test(f.message)), `${rule} ${re}: got ${JSON.stringify(failures.map((f) => `${f.rule} ${f.message}`))}`)

  test('DB-VAL-F11 the output is refused when the file disagrees with its hash or counts, or is broken inside [REQ-15]', () => {
    assert.deepEqual(rules(good.outDir), [])
    has(rules(tamper({ db: (d) => d.exec("UPDATE places SET name = 'changed' WHERE n = 1") })), 'F-11', /content hash/)
    has(rules(tamper({ db: (d) => d.exec('UPDATE layers SET place_count = place_count + 1 WHERE idx = 2') })), 'F-11', /place_count/)
    has(rules(tamper({ db: (d) => d.exec('DELETE FROM place_search WHERE n = 3') })), 'F-11', /place_search/)
    has(rules(tamper({ db: (d) => d.exec("INSERT INTO photos(n, pos, src, page, licence, artist) VALUES (99999, 0, 'a', 'b', 'c', 'd')") })), 'F-11', /foreign_key_check/)
    has(rules(tamper({ db: (d) => d.exec("UPDATE layers SET attribution = '' WHERE idx = 1") })), 'F-11', /no licence or attribution|content hash/)
    has(rules(tamper({ bytes: (b) => b.fill(0xff, 4096 * 5, 4096 * 5 + 200) })), 'F-11', /integrity|cannot be checked|content hash/)
  })

  test('DB-VAL-F12 the schema and header rules: a view, a trigger, a changed version, WAL bytes, a generated column [REQ-05]', () => {
    has(rules(tamper({ db: (d) => d.exec('CREATE VIEW v AS SELECT 1 AS x') })), 'F-12', /view/)
    has(rules(tamper({ db: (d) => d.exec('CREATE TRIGGER t AFTER DELETE ON meta BEGIN SELECT 1; END') })), 'F-12', /trigger/)
    has(rules(tamper({ db: (d) => d.exec('PRAGMA user_version = 2') })), 'F-12', /user_version/)
    has(rules(tamper({ db: (d) => d.exec('PRAGMA application_id = 5') })), 'F-12', /application_id/)
    has(rules(tamper({ db: (d) => d.exec('CREATE TABLE extra(a INTEGER, b INTEGER GENERATED ALWAYS AS (a + 1) VIRTUAL)') })), 'F-12', /forbidden|generated/i)
    has(rules(tamper({ bytes: (b) => ((b[18] = 2), (b[19] = 2)) })), 'F-12', /WAL|journal/)
    has(rules(tamper({ db: (d) => d.exec('CREATE VIRTUAL TABLE s USING fts5(x)') })), 'F-12', /forbidden|virtual/i)
  })

  test('DB-VAL-F13 the points file must be valid and agree with the database row for row [REQ-03]', () => {
    const recOffset = (b) => b.readUInt32LE(20)
    has(rules(tamper({ points: (b) => b.writeInt32LE(b.readInt32LE(recOffset(b)) + 100000, recOffset(b)) })), 'F-13', /invalid|cell/)
    has(rules(tamper({ points: (b) => (b[recOffset(b) + 12] ^= 1) })), 'F-13', /does not match/)
    has(rules(tamper({ points: (b) => (b[recOffset(b) + 13] ^= 1) })), 'F-13', /does not match/)
    has(rules(tamper({ points: (b) => (b[recOffset(b) + 15] ^= 1) })), 'F-13', /does not match/)
    has(rules(tamper({ points: (b) => (b[0] = 0) })), 'F-13', /invalid/)
    has(rules(tamper({ points: (b) => (b[48] ^= 1) })), 'F-13', /content hash/)
    has(rules(tamper({ points: (b) => b.writeUInt16LE(17, 44) })), 'F-13', /layer count/)
  })

  test('DB-VAL-F14 the downloads must match the manifest: a changed byte, a wrong size or hash, a header with a time [REQ-05]', () => {
    const flip = (file) => (dir) => {
      const f = path.join(dir, readJson(path.join(dir, 'manifest.json'))[file].file)
      const b = fs.readFileSync(f)
      b[b.length >> 1] ^= 1
      fs.writeFileSync(f, b)
    }
    for (const file of ['db', 'points']) {
      const dir = tamper({})
      flip(file)(dir)
      has(rules(dir), 'F-14', /gzip sha256|does not decompress|unzips/)
    }
    has(rules(tamper({ manifest: (m) => (m.db.sha256 = '0'.repeat(64)) })), 'F-14', /different sha256/)
    has(rules(tamper({ manifest: (m) => (m.points.gzipBytes += 1) })), 'F-14', /bytes/)
    has(rules(tamper({ manifest: (m) => (m.dataVersion = 'x') })), 'F-14', /dataVersion/)
    has(rules(tamper({ manifest: (m) => (m.foldVersion = 2) })), 'F-14', /foldVersion/)
    const dir = tamper({})
    const m = readJson(path.join(dir, 'manifest.json'))
    const gz = fs.readFileSync(path.join(dir, m.points.file))
    gz.writeUInt32LE(1234567, 4)
    fs.writeFileSync(path.join(dir, m.points.file), gz)
    has(rules(dir), 'F-14', /modification time/)
    fs.rmSync(path.join(dir, 'manifest.json'))
    has(rules(dir), 'F-14', /manifest.json cannot be read/)
  })

  test('DB-VAL-F15 sanity sizes: a database over 100 MB, a download over 30 MB, a points file over 5 MB are refused [REQ-15]', () => {
    has(rules(tamper({ manifest: (m) => (m.db.bytes = 101e6) })), 'F-15', /database is/)
    assert.ok(!rules(tamper({ manifest: (m) => (m.db.bytes = 99e6) })).some((f) => /database is/.test(f.message)), '99 MB is allowed')
    has(rules(tamper({ manifest: (m) => (m.db.gzipBytes = 31e6) })), 'F-15', /download/)
    has(rules(tamper({ manifest: (m) => (m.points.bytes = 5.1e6) })), 'F-15', /points file/)
  })
})

describe('the threshold rules (F-16)', () => {
  // the fixture holds a made-up record of the Milestone Society's, so its baseline is that of data with the Society's records
  const baseline = (obj) => (dir) => {
    fs.mkdirSync(path.join(dir, 'scripts/app'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'scripts/app/baseline-society.json'), JSON.stringify(obj))
  }

  test('DB-VAL-F16a a layer that lost over 20 percent of its places is refused, and --accept lets it through once [REQ-15]', () => {
    const b = baseline({ layers: { rocks: { places: 100 } } })
    fails('F-16', b, {}, /rocks lost more than 20 percent.*--accept shrink:rocks/)
    const m = passes(b, { args: ['--accept', 'shrink:rocks'] })
    assert.equal(m.counts.places, 267)
    // exactly 80 percent is not a loss of over 20 percent
    const have = rocksCount()
    passes(baseline({ layers: { rocks: { places: Math.floor(have / 0.8) } } }))
    fails('F-16', baseline({ layers: { rocks: { places: Math.floor(have / 0.8) + 2 } } }), {}, /rocks/)
  })

  test('DB-VAL-F16b unstable ids rising by more than 20, and duplicate pairs by more than 25 percent, are refused [REQ-09]', () => {
    const renameNine = recs('artwork-1.json', (r) => r.filter((x) => !x.id.startsWith('artwork-')).slice(0, 9).forEach((x, i) => (x.id = `artwork-extra-${i}`)))
    fails('F-16', (dir) => (renameNine(dir), baseline({ unstableIds: 0 })(dir)), {}, /unstable ids rose from 0 to 2\d/)
    assert.equal(passes((dir) => (renameNine(dir), baseline({ unstableIds: 1 })(dir))).warnings.unstableIds, 21)
    passes((dir) => (renameNine(dir), baseline({ unstableIds: 1 })(dir)), { args: ['--accept', 'unstable-ids'] })
    fails('F-16', baseline({ duplicatePairs: 1 }), {}, /duplicate pairs rose from 1 to 4/)
    passes(baseline({ duplicatePairs: 4 }))
    fails('F-16', baseline({ duplicatePairs: 3 }), {}, /rose from 3 to 4/) // 4 is a third more than 3
    passes(baseline({ duplicatePairs: 4 }))
    passes(baseline({ duplicatePairs: 1 }), { args: ['--accept', 'duplicates'] })
  })

  test('DB-VAL-F16c a layer with no tier 1 place is refused, and --accept lets it through [REQ-15]', () => {
    const noTier1 = (dir) => {
      const repo = readFixtureRepo(dir)
      repo.records.set('rocks-1', [])
      writeFixtureRepo(dir, repo)
    }
    fails('F-16', noTier1, {}, /rocks has no tier 1 place/)
    passes(noTier1, { args: ['--accept', 'no-tier1:rocks'] })
  })

  test('DB-VAL-F16e changed content under the baseline\'s own date and revision is refused as a stale revision, and a raised revision or --accept lets it through (data-integrity F5) [REQ-05][REQ-15]', () => {
    const name = `${NAME}-stale`
    const dir = copyFixture('v1', name)
    try {
      const out = path.join(dir, 'out')
      const args = ['--repo', dir, '--photos-root', PHOTOS_ROOT, '--out', out, '--quiet']
      assert.equal(runCli([...args, '--write-baseline']).status, 0)
      assert.equal(runCli(args).status, 0, 'the same content again is the same version')
      // A name corrected in one record: another content hash, the same newest `fetched` date, the same revision.
      const file = path.join(dir, 'data/layers', 'rocks-1.json')
      editJson(file, (r) => {
        r[0].name = `${r[0].name} (corrected)`
      })
      const stale = runCli(args)
      assert.equal(stale.status, 1, stale.stderr)
      assert.ok(stale.stderr.startsWith('FAIL F-16:'), stale.stderr)
      assert.match(stale.stderr, /raise scripts\/app\/data-revision\.txt.*--accept stale-revision/)
      assert.equal(runCli([...args, '--accept', 'stale-revision']).status, 0)
      fs.writeFileSync(path.join(dir, 'scripts/app/data-revision.txt'), '1\n')
      assert.equal(runCli(args).status, 0, 'with the revision raised it builds')
      assert.match(readJson(path.join(out, 'manifest.json')).dataVersion, /\.1\./)
    } finally {
      removeScratch(name)
    }
  })

  test('DB-VAL-F16f data with the Milestone Society\'s records has its own baseline, the Society\'s copyright in its notice, and is for apps from 0.11.0 on; the same data without them has none of that [REQ-05][REQ-13]', () => {
    const name = `${NAME}-society`
    const dir = copyFixture('v1', name)
    try {
      const out = path.join(dir, 'out')
      const args = ['--repo', dir, '--photos-root', PHOTOS_ROOT, '--out', out, '--quiet']
      const notice = () => {
        const m = readJson(path.join(out, 'manifest.json'))
        const db = new DatabaseSync(path.join(out, 'raw', m.db.file.replace(/\.gz$/, '')), { readOnly: true })
        try {
          return { min: m.minAppVersion, notice: db.prepare("SELECT value FROM meta WHERE key = 'licence_notice'").get().value }
        } finally {
          db.close()
        }
      }
      const rename = (from, to) => editJson(path.join(dir, 'data/layers', 'milestones-1.json'), (r) => {
        r.find((x) => x.id === from).id = to
      })
      rename('mss-zz_test01', 'nhle-1')
      assert.equal(runCli([...args, '--write-baseline']).status, 0)
      assert.deepEqual([notice().min, /Milestone Society/.test(notice().notice)], ['0.1.0', false])
      assert.ok(fs.existsSync(path.join(dir, 'scripts/app/baseline.json')))
      rename('nhle-1', 'mss-zz_test01')
      const first = runCli([...args, '--write-baseline'])
      assert.equal(first.status, 0, first.stderr)
      assert.ok(fs.existsSync(path.join(dir, 'scripts/app/baseline-society.json')), 'the stale-revision rule of baseline.json did not apply')
      assert.equal(notice().min, '0.11.0')
      assert.match(notice().notice, /^This database combines .* The Milestone Society's records are the copyright of The Milestone Society, used with its permission\. They are not under an open licence\.$/)
    } finally {
      removeScratch(name)
    }
  })

  test('DB-VAL-F16g losing the aliases of the last release is refused, for marks would be lost with them; the made alias file is read before the hand-made one [REQ-05][REQ-09]', () => {
    const aliases = (name, n) => (dir) => {
      const ids = readJson(path.join(dir, 'data/layers', 'rocks-1.json')).map((r) => r.id)
      fs.mkdirSync(path.join(dir, 'scripts/layers'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'scripts/layers', name), JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [`was-${i}`, ids[0]]))))
    }
    fails('F-16', (dir) => (aliases('id-aliases.json', 7)(dir), baseline({ aliases: 10 })(dir)), {}, /7 aliases and the last release 10.*aliases\.mjs.*--accept aliases/)
    const m = passes((dir) => (aliases('id-aliases.json', 7)(dir), aliases('id-aliases.built.json', 9)(dir), baseline({ aliases: 10 })(dir)))
    assert.equal(m.counts.aliases, 9)
  })

  test('DB-VAL-F16d --write-baseline records the counts, and the next build against it passes; the accepted codes are in the report [REQ-15]', () => {
    const name = `${NAME}-base`
    const dir = copyFixture('v1', name)
    try {
      const out = path.join(dir, 'out')
      const args = ['--repo', dir, '--photos-root', PHOTOS_ROOT, '--out', out, '--quiet']
      assert.equal(runCli([...args, '--write-baseline']).status, 0)
      const base = readJson(path.join(dir, 'scripts/app/baseline-society.json'))
      assert.equal(base.places, 267)
      assert.equal(base.layers.rocks.places, rocksCount())
      assert.equal(runCli(args).status, 0)
      // lose most of rocks, accept it, and see it in the report
      const repo = readFixtureRepo(dir)
      repo.records.set('rocks-2', repo.records.get('rocks-2').slice(0, 1))
      writeFixtureRepo(dir, repo)
      // (a release that changes the content also raises the revision, or the build refuses it: DB-VAL-F16e)
      fs.writeFileSync(path.join(dir, 'scripts/app/data-revision.txt'), '1\n')
      assert.equal(runCli(args).status, 1)
      assert.equal(runCli([...args, '--accept', 'shrink:rocks']).status, 0)
      assert.deepEqual(readJson(path.join(out, 'build-report.json')).accepted, ['shrink:rocks'])
    } finally {
      removeScratch(name)
    }
  })
})

function rocksCount() {
  return readJson(path.join(fixtureDir('v1'), 'data/layers.json')).find((l) => l.key === 'rocks').count
}
