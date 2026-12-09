// The OpenStreetMap extract step, the cheap probe and the curated-layer candidates, with stand-ins for the network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { prepareOsm, unlinkPbf, linkIntoTree } from '../lib/osm.mjs'
import { probe } from '../lib/probe.mjs'
import { curatedCandidates } from '../lib/curated.mjs'

const NOW = new Date('2026-12-09T03:00:00Z')
const CFG = { url: 'https://example.invalid/uk.osm.pbf', sharedDir: 'shared', intervalDays: 7, extractGB: 2.5 }
function setup({ cachedMd5, sharedMd5 } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'osm-'))
  const osmDir = path.join(repo, 'tool', 'osm')
  fs.mkdirSync(osmDir, { recursive: true })
  if (cachedMd5) fs.writeFileSync(path.join(osmDir, 'poi.meta.json'), JSON.stringify({ md5: cachedMd5, data_as_of: '2026-11-20T21:21:21Z' }))
  if (sharedMd5) {
    fs.mkdirSync(path.join(repo, 'shared'))
    fs.writeFileSync(path.join(repo, 'shared', 'united-kingdom-latest.osm.pbf'), 'PBF')
    fs.writeFileSync(path.join(repo, 'shared', 'united-kingdom-latest.osm.pbf.md5'), `${sharedMd5}  united-kingdom-latest.osm.pbf\n`)
  }
  const calls = []
  const deps = (o = {}) => ({
    fetchMd5: async () => { if (o.md5 === null) throw new Error('offline'); return `${o.md5 ?? 'new'}  x\n` },
    download: async (dir) => { calls.push('download'); fs.writeFileSync(path.join(dir, 'united-kingdom-latest.osm.pbf'), 'PBF'); return { ok: !o.downloadFails, error: 'refused' } },
    buildIndex: async (dir) => { calls.push('index'); fs.writeFileSync(path.join(dir, 'poi.meta.json'), JSON.stringify({ md5: o.md5 ?? 'new', data_as_of: '2026-12-08T21:21:21Z' })); fs.writeFileSync(path.join(dir, 'poi.jsonl'), '{}\n'); return { ok: true } },
    freeGB: () => o.free ?? 100,
  })
  return { repo, osmDir, calls, deps }
}

test('an unchanged extract is not fetched: the index of the last check is used', async () => {
  const s = setup({ cachedMd5: 'same' })
  const r = await prepareOsm({ cfg: CFG, repo: s.repo, osmDir: s.osmDir, now: NOW, deps: s.deps({ md5: 'same' }) })
  assert.equal(r.status, 'unchanged')
  assert.deepEqual(s.calls, [])
  assert.equal(r.requests, 1)
})

test('a newer extract is downloaded into the checker folder, indexed, and deleted afterwards', async () => {
  const s = setup({ cachedMd5: 'old' })
  const r = await prepareOsm({ cfg: CFG, repo: s.repo, osmDir: s.osmDir, now: NOW, deps: s.deps({ md5: 'new' }) })
  assert.equal(r.status, 'refreshed')
  assert.deepEqual(s.calls, ['download', 'index'])
  assert.equal(r.dataAsOf, '2026-12-08T21:21:21Z')
  unlinkPbf(s.osmDir)
  assert.ok(!fs.existsSync(path.join(s.osmDir, 'united-kingdom-latest.osm.pbf')))
  assert.ok(fs.existsSync(path.join(s.osmDir, 'poi.jsonl')))
})

test('the shared extract, when current, is used in place and never copied', async () => {
  const s = setup({ sharedMd5: 'new' })
  const r = await prepareOsm({ cfg: CFG, repo: s.repo, osmDir: s.osmDir, now: NOW, deps: s.deps({ md5: 'new' }) })
  assert.equal(r.status, 'refreshed')
  assert.deepEqual(s.calls, ['index'])
  assert.ok(fs.lstatSync(path.join(s.osmDir, 'united-kingdom-latest.osm.pbf')).isSymbolicLink())
  unlinkPbf(s.osmDir)
  assert.ok(fs.existsSync(path.join(s.repo, 'shared', 'united-kingdom-latest.osm.pbf')), 'the shared extract is left alone')
})

test('Geofabrik out of reach, a refused download or too little disk: the earlier index is used and it says so', async () => {
  const off = setup({ cachedMd5: 'old' })
  assert.equal((await prepareOsm({ cfg: CFG, repo: off.repo, osmDir: off.osmDir, now: NOW, deps: off.deps({ md5: null }) })).status, 'stale')
  const none = setup({})
  assert.equal((await prepareOsm({ cfg: CFG, repo: none.repo, osmDir: none.osmDir, now: NOW, deps: none.deps({ md5: null }) })).status, 'failed')
  const refused = setup({ cachedMd5: 'old' })
  const r = await prepareOsm({ cfg: CFG, repo: refused.repo, osmDir: refused.osmDir, now: NOW, deps: refused.deps({ downloadFails: true }) })
  assert.equal(r.status, 'stale')
  assert.ok(!fs.existsSync(path.join(refused.osmDir, 'united-kingdom-latest.osm.pbf')), 'a part download is not kept')
  const full = setup({ cachedMd5: 'old' })
  const d = await prepareOsm({ cfg: CFG, repo: full.repo, osmDir: full.osmDir, now: NOW, minFreeGB: 15, deps: full.deps({ free: 10 }) })
  assert.equal(d.status, 'stale')
  assert.match(d.note, /10 GB free/)
  assert.deepEqual(full.calls, [])
})

test('a recent index is not replaced before its interval unless forced', async () => {
  const s = setup({ cachedMd5: 'old' })
  const r = await prepareOsm({ cfg: CFG, repo: s.repo, osmDir: s.osmDir, now: NOW, state: { lastIndexed: '2026-12-07T03:00:00Z' }, deps: s.deps({ md5: 'new' }) })
  assert.equal(r.status, 'not due')
  const f = await prepareOsm({ cfg: CFG, repo: s.repo, osmDir: s.osmDir, now: NOW, force: true, state: { lastIndexed: '2026-12-07T03:00:00Z' }, deps: s.deps({ md5: 'new' }) })
  assert.equal(f.status, 'refreshed')
})

test('the index goes into the copy as hard links, which survive a rebuild of the index', () => {
  const s = setup({ cachedMd5: 'x' })
  fs.writeFileSync(path.join(s.osmDir, 'poi.jsonl'), 'one\n')
  const tree = path.join(s.repo, 'tree')
  linkIntoTree(s.osmDir, tree, false)
  fs.writeFileSync(path.join(s.osmDir, 'poi.jsonl.part'), 'two\n')
  fs.renameSync(path.join(s.osmDir, 'poi.jsonl.part'), path.join(s.osmDir, 'poi.jsonl'))
  assert.equal(fs.readFileSync(path.join(tree, 'poi.jsonl'), 'utf8'), 'one\n')
})

test('the probe reads an ArcGIS layer edit date, and says unknown when it cannot', async () => {
  const spec = { type: 'arcgis-layer', url: 'https://example.invalid/FeatureServer/0' }
  assert.equal((await probe(spec, async () => ({ editingInfo: { lastEditDate: 1765000000000 } }))).validator, 'lastEdit 2025-12-06T05:46:40.000Z')
  assert.equal((await probe(spec, async () => ({}))).validator, null)
  assert.equal((await probe(spec, async () => { throw new Error('offline') })).validator, null)
  assert.equal((await probe(undefined, async () => ({}))).validator, null)
})

test('candidates for a curated layer: works by its artist in the bulk layers, not already listed, one per name', () => {
  const layers = [{ key: 'gormley', curated: true }, { key: 'landart', curated: true }, { key: 'artwork' }]
  const built = {
    gormley: [{ id: 'angel', name: 'Angel of the North', ll: [54.914, -1.589], artist: 'Antony Gormley' },
      { id: '6-times-left', name: '6 TIMES: Left', ll: [55.95, -3.2], artist: 'Antony Gormley' },
      { id: 'another-place', name: 'Another Place', ll: [53.47, -3.05], artist: 'Antony Gormley' }],
    landart: [{ id: 'sky', name: 'Kielder Skyspace', ll: [55.2, -2.5], artist: 'James Turrell' }, { id: 'sky2', name: 'Cat Cairn', ll: [55.1, -2.4], artist: 'James Turrell' },
      { id: 'kelpies', name: 'The Kelpies', ll: [56.02, -3.75], artist: 'Andy Scott' }],
    artwork: [
      { id: 'wd-q1', name: 'Angel (copy)', ll: [54.9141, -1.5891], artist: 'Antony Gormley' },
      { id: 'wd-q2', name: 'Exposure', ll: [51.5, 0.7], artist: 'Antony Gormley' },
      { id: 'osm-n7', name: 'Exposure', ll: [51.5003, 0.7], artist: 'Antony Gormley' },
      { id: 'osm-n8', name: 'Another Place', ll: [53.49, -3.06], artist: 'Antony Gormley' },
      { id: 'osm-r9', name: '6 TIMES', ll: [55.97, -3.18], artist: 'Antony Gormley' },
      { id: 'wd-q3', name: 'Roden Crater study', ll: [53, -2], artist: 'James Turrell' },
      { id: 'wd-q4', name: 'Something', ll: [52, -1], artist: 'Someone Else' },
      { id: 'wd-q5', name: 'Heavy Horse', ll: [55.86, -4.3], artist: 'Andy Scott' },
    ],
  }
  const c = curatedCandidates(built, layers, { gormley: ['Antony Gormley'], landart: 'own' })
  assert.deepEqual(c.map((x) => [x.layer, x.id, x.parts]), [['gormley', 'osm-n7', 2], ['landart', 'wd-q3', 1]])
})
