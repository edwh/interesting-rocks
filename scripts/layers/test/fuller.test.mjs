// Duplicates go to the record that says more (scripts/layers/fuller.mjs), through the real build too: ids, photos with their
// credits, and both sources' references are kept.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fullness, isFuller, namesIt } from '../fuller.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

test('ST-FULLER-01 a real name, a photo and real words count; stock phrases and a bare kind do not', () => {
  assert.equal(namesIt({ name: 'Ghost sign, Boundary Road, Westminster', place: 'Boundary Road, Westminster' }), false)
  assert.equal(namesIt({ name: 'Army Club Cigarettes', place: 'Westminster' }), true)
  const bare = { name: 'War Memorial', kind: 'War memorial', place: 'Ayton' }
  assert.ok(isFuller({ ...bare, about: 'Inscription: to the men of this parish who fell.' }, bare))
  assert.ok(!isFuller({ ...bare, about: 'A faded hand-painted advertising sign on a wall; the sources do not say what it advertised.' }, bare))
  assert.ok(isFuller({ ...bare, photos: [{}] }, bare))
  assert.ok(!isFuller({ ...bare }, bare), 'an equal record changes nothing')
  assert.ok(fullness({ ...bare, kind: 'Listed building, Category A' }) < fullness(bare), 'a list entry that does not say what it is')
})

test("ST-FULLER-02 the Milestone Society's record always wins, and a place added through the app is left alone", () => {
  const poor = { name: 'Milestone', src: 'mss ab_1' }, rich = { name: 'The Long Stone', about: 'x'.repeat(200), photos: [{}, {}], src: 'nhle 1' }
  assert.equal(isFuller(rich, poor), false)
  assert.equal(isFuller(poor, rich), true)
  assert.equal(isFuller(rich, { ...poor, src: '', _app: true }), false)
})

test('ST-FULLER-03 in a build the fuller record is shown under the first id, with both references, and photos keep their credits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuller-'))
  for (const d of ['scripts/layers', 'scripts/work/layers', 'data/layers']) fs.mkdirSync(path.join(dir, d), { recursive: true })
  for (const f of ['build-layers.mjs', 'layers/stable-id.mjs', 'layers/fuller.mjs']) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(dir, 'scripts', f))
  const photo = (n) => ({ src: `https://upload.example/${n}.jpg`, page: `https://commons.example/File:${n}.jpg`, license: 'CC BY-SA 4.0', artist: `Ann ${n}` })
  const at = (n) => [54 + n / 10, -3]
  const write = (k, v) => fs.writeFileSync(path.join(dir, 'scripts/work/layers', `${k}.json`), JSON.stringify(v))
  write('one', [
    { name: 'Pump', kind: 'Pump', ll: at(1), src: 'wikidata Q1', photos: [photo(1)] },
    { name: 'The Jubilee Pump', kind: 'Pump', ll: at(2), src: 'wikidata Q2', about: 'Given to the village in 1897 by the miller.', photos: [] },
    { name: 'Pump', kind: 'Pump', ll: at(3), src: 'wikidata Q3', photos: [] },
  ])
  write('two', [
    { name: 'Queen Anne Pump', kind: 'Pump', ll: at(1), src: 'osm node 1; wikidata Q1', about: 'A lead pump dated 1709, moved here from the green.', year: '1709', photos: [] },
    { name: 'Queen Anne Pump', kind: 'Pump', ll: at(1), src: 'osm node 9; wikidata Q1', photos: [] },
    { name: 'Pump', kind: 'Pump', ll: at(2), src: 'osm node 2; wikidata Q2', photos: [photo(2)] },
  ])
  fs.writeFileSync(path.join(dir, 'scripts/layers.config.json'), JSON.stringify([{ key: 'pumps', name: 'Pumps', sources: ['one', 'two'], source: 'x', licence: 'y', attribution: 'Both sources.' }]))
  const r = spawnSync(process.execPath, ['scripts/build-layers.mjs'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const recs = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir, 'data/layers.json'), 'utf8'))[0].files.flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f.file), 'utf8'))).map((x) => [x.id, x]))
  assert.deepEqual(Object.keys(recs).sort(), ['wd-q1', 'wd-q2', 'wd-q3'])
  assert.equal(recs['wd-q1'].name, 'Queen Anne Pump')
  assert.equal(recs['wd-q1'].src, 'osm node 1; wikidata Q1; wikidata Q1')
  assert.deepEqual(recs['wd-q1'].photos.map((p) => p.artist), ['Ann 1'], 'the photo of the record it replaced, with its own credit')
  assert.equal(recs['wd-q1'].tier, 1)
  assert.equal(recs['wd-q2'].name, 'The Jubilee Pump', 'the first record is the fuller one')
  assert.deepEqual(recs['wd-q2'].photos.map((p) => [p.artist, p.license]), [['Ann 2', 'CC BY-SA 4.0']])
})
