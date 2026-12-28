// The milestones layer keeps the Milestone Society's record of a stone and drops the copies OpenStreetMap and Historic
// England have of it (Edward, 18 Dec 2026: "Milestone Society at the same location as OpenStreetMap, we should just use
// the Milestone Society's data"), taking their free photos with it. The records here are made up.
// Run: node --test scripts/layers/test/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BUILD = path.join(HERE, '..', '..', 'build-layers.mjs')
const REAL = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'layers.config.json'), 'utf8'))
// The milestones layer exactly as configured, so a change to its dedupe settings is tested here too.
const MILESTONES = REAL.find((l) => l.key === 'milestones')

// Metres north of a point, as a latitude offset (1 degree is about 111.2 km).
const north = ([lat, lon], m) => [lat + m / 111195, lon]
const AT = [53.2, -2.8]
const photo = (n) => ({ src: `https://upload.wikimedia.org/x/${n}.jpg`, page: `https://commons.wikimedia.org/wiki/File:${n}.jpg`, license: 'CC BY-SA 4.0', artist: 'A. Walker', title: `${n}.jpg` })
const society = (id, ll, more = {}) => ({ id: `mss ${id}`, src: `mss ${id}`, name: 'Milestone, A56', ll, kind: 'Milestone', place: 'Cheshire', tier: 1, photos: [], ...more })

function build (societyRecords, others) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'milestones-dedupe-'))
  const w = (rel, v) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), JSON.stringify(v))
  }
  const { fetch, ...layer } = MILESTONES
  w('scripts/layers.config.json', [layer])
  w('scripts/work/layers/milestones-society.json', societyRecords)
  w('scripts/work/layers/milestones.json', others)
  w('scripts/layers/overrides.json', {})
  fs.mkdirSync(path.join(dir, 'data', 'layers'), { recursive: true })
  const r = spawnSync(process.execPath, [BUILD], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const out = ['1', '2'].flatMap((t) => {
    const f = path.join(dir, 'data', 'layers', `milestones-${t}.json`)
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []
  })
  fs.rmSync(dir, { recursive: true, force: true })
  return Object.fromEntries(out.map((p) => [p.id, p]))
}

test('MS-DEDUPE-01 within 50 m, whatever its name, an OpenStreetMap stone is the Society\'s and is dropped; its free photo moves across', () => {
  const got = build(
    [society('CH_CHWA03', AT)],
    [
      { id: 'o1', src: 'osm node 101', name: 'Old milepost (Chester 3)', ll: north(AT, 40), photos: [photo('near')] },
      { id: 'h2', src: 'nhle 1000102', name: 'Milestone', ll: north(AT, 70), grade: 'II', photos: [] },
    ],
  )
  assert.deepEqual(Object.keys(got).sort(), ['mss-ch_chwa03', 'nhle-1000102'])
  assert.deepEqual(got['mss-ch_chwa03'].photos.map((p) => p.page), [photo('near').page])
})

test('MS-DEDUPE-02 a Historic England stone up to 150 m away is dropped only when the Society\'s record says it is listed', () => {
  const listed = society('CH_LIST1', AT, { grade: 'II' })
  const plain = society('CH_PLAIN1', [54.0, -2.8])
  const got = build(
    [listed, plain],
    [
      { id: 'h1', src: 'nhle 1000001', name: 'Milestone 120m north of the bridge', ll: north(listed.ll, 120), grade: 'II', photos: [] },
      { id: 'h2', src: 'nhle 1000002', name: 'Milestone near the inn', ll: north(plain.ll, 120), grade: 'II', photos: [] },
      { id: 'h3', src: 'nhle 1000003', name: 'Milestone far off', ll: north(listed.ll, 200), grade: 'II', photos: [] },
    ],
  )
  assert.deepEqual(Object.keys(got).sort(), ['mss-ch_list1', 'mss-ch_plain1', 'nhle-1000002', 'nhle-1000003'])
})

test('MS-DEDUPE-03 the Society\'s ids: national id in lower case, dataset code first, fractions spelt out', () => {
  const got = build(
    [
      society('CH_CHWA03', AT),
      society('fp/AG_NN0521V', north(AT, 1000), { kind: 'Fingerpost' }),
      society('cn/BOL-08¼', north(AT, 2000), { kind: 'Canal milepost' }),
      society('cn/BOL-08½', north(AT, 3000), { kind: 'Canal milepost' }),
    ],
    [],
  )
  assert.deepEqual(Object.keys(got).sort(), ['mss-ch_chwa03', 'mss-cn-bol-08h', 'mss-cn-bol-08q', 'mss-fp-ag_nn0521v'])
})

test('MS-DEDUPE-04 beside the Society\'s records no stone comes from OpenStreetMap alone; without them, they stay', () => {
  const others = [
    { id: 'o1', src: 'osm node 101', name: 'Milestone', ll: north(AT, 5000), photos: [] },
    { id: 'h1', src: 'nhle 1000001', name: 'Milestone at the ford', ll: north(AT, 9000), grade: 'II', photos: [] },
  ]
  assert.deepEqual(Object.keys(build([society('CH_CHWA03', AT)], others)).sort(), ['mss-ch_chwa03', 'nhle-1000001'])
  assert.deepEqual(Object.keys(build([], others)).sort(), ['nhle-1000001', 'osm-n101'])
})

test('MS-DEDUPE-05 a milepost at five eighths keeps its own id, apart from the whole mile\'s', () => {
  const got = build([society('cn/LLC-063', AT, { kind: 'Canal milepost' }), society('cn/LLC-063⅝', north(AT, 1000), { kind: 'Canal milepost' })], [])
  assert.deepEqual(Object.keys(got).sort(), ['mss-cn-llc-063', 'mss-cn-llc-0635e'])
})
