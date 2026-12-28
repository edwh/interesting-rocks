// The real repository builds (data.md 15 "build.real"): about 6 s. The counts it is held to are those of
// scripts/app/baseline.json, which a maintainer rewrites with --write-baseline when a new fetch is published; the
// threshold rules of data.md 4.5 (F-16) run against the same file, so a fetch that half failed stops here.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { PointsFile } from '../../core/src/points/points.ts'
import { build } from './lib/build.mjs'
import { ROOT, readJson, removeScratch, runCli, scratch } from './lib/fixtures.mjs'
import { verifyOutput } from './lib/verify.mjs'

const NAME = 'real-test'
let result
// The committed data, or in a release's checkout the data with the Milestone Society's records (docs/app/society-data.md).
const SOCIETY = readJson(path.join(ROOT, 'data/layers.json')).some((l) => /© The Milestone Society/.test(l.attribution))
const baseline = readJson(path.join(ROOT, SOCIETY ? 'scripts/app/baseline-society.json' : 'scripts/app/baseline.json'))

before(() => {
  const dir = scratch(NAME)
  result = build({ repo: ROOT, out: path.join(dir, 'first') })
})
after(() => removeScratch(NAME))

describe('the real data', () => {
  test('DB-REAL-01 the real repository builds: the layers and the places of the baseline, one id made up, thresholds passed [REQ-05][REQ-15]', () => {
    const m = result.manifest
    assert.equal(m.counts.layers, Object.keys(baseline.layers).length)
    assert.equal(m.counts.aliases, baseline.aliases)
    assert.equal(m.counts.places, baseline.places)
    assert.equal(m.repairs.idSynthesised, 1)
    assert.deepEqual(result.report.repairs.idSynthesised, ['ghostsigns: & -> h-ghostsigns-343b65a4'])
    assert.equal(result.report.baselineUsed, true)
    assert.deepEqual(result.report.accepted, [])
    for (const l of m.layers) assert.equal(l.count, baseline.layers[l.key].places, l.key)
    assert.equal(m.warnings.unstableIds, baseline.unstableIds)
    assert.equal(m.warnings.duplicatePairs, baseline.duplicatePairs)
  })

  test('DB-REAL-02 the output verifies, and the sizes are those measured: a database of about 70 MB (83 MB with the records of the Milestone Society) and a points file of 16 bytes a place [REQ-03]', () => {
    assert.deepEqual(verifyOutput(result.outDir), [])
    const m = result.manifest
    const [low, high] = SOCIETY ? [75e6, 92e6] : [60e6, 80e6]
    assert.ok(m.db.bytes > low && m.db.bytes < high, `${m.db.bytes}`)
    assert.ok(m.db.gzipBytes < 28e6, `${m.db.gzipBytes}`)
    assert.equal(m.points.bytes, 64 + 8 * PointsFile.parse(fs.readFileSync(result.files.points)).cellCount + 16 * m.counts.places)
  })

  test('DB-REAL-03 ids keep their shape and stay unique, and the id made up for the one record without one is the stable one [REQ-09]', () => {
    const db = new DatabaseSync(result.files.db, { readOnly: true })
    try {
      // the id list of a published release is not committed, so "no id changed" is held by the rules (ids are never made
      // from build order here, and the made-up one is a hash of its record) and by the unstable-id threshold of F-16
      const row = db.prepare("SELECT l.key AS layer, p.name FROM places p JOIN layers l ON l.idx = p.layer WHERE p.id = 'h-ghostsigns-343b65a4'").get()
      assert.deepEqual({ ...row }, { layer: 'ghostsigns', name: '&' })
      assert.equal(db.prepare("SELECT COUNT(*) AS c FROM places WHERE id NOT GLOB '[a-z0-9]*' OR length(id) > 80").get().c, 0)
      assert.equal(db.prepare('SELECT COUNT(DISTINCT id) AS c FROM places').get().c, baseline.places)
    } finally {
      db.close()
    }
  })

  test('DB-REAL-05 no existing id changed: the ids in the database are exactly the ids of the source files plus the one made up [REQ-09]', () => {
    const source = new Set()
    for (const L of readJson(path.join(ROOT, 'data/layers.json'))) {
      for (const f of L.files) for (const r of readJson(path.join(ROOT, f.file))) if (r.id) source.add(r.id)
    }
    const db = new DatabaseSync(result.files.db, { readOnly: true })
    try {
      const ids = new Set(db.prepare('SELECT id FROM places').all().map((r) => r.id))
      source.add('h-ghostsigns-343b65a4')
      assert.equal(ids.size, source.size)
      for (const id of source) assert.ok(ids.has(id), id)
    } finally {
      db.close()
    }
  })

  test('DB-REAL-04 a second build with another time zone and the Turkish locale has the same content hash and the same bytes [REQ-15]', () => {
    const out = path.join(scratch(`${NAME}-second`), 'o')
    try {
      const r = runCli(['--repo', ROOT, '--out', out, '--quiet'], { TZ: 'Pacific/Auckland', LC_ALL: 'tr_TR.UTF-8' })
      assert.equal(r.status, 0, r.stderr)
      const second = readJson(path.join(out, 'manifest.json'))
      assert.equal(second.contentHash, result.manifest.contentHash)
      assert.equal(second.db.sha256, result.manifest.db.sha256)
      assert.equal(second.db.gzipSha256, result.manifest.db.gzipSha256)
      assert.equal(second.points.gzipSha256, result.manifest.points.gzipSha256)
    } finally {
      removeScratch(`${NAME}-second`)
    }
  })
})
