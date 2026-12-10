// Places added through the app (docs/app/design/new-places.md 5.2 and 5.3): apply-corrections.mjs --app-places
// writes the export's "places" into scripts/layers/app-places.json and deletes its "removed"; build-layers.mjs adds
// them to their layer under their ir- id. Each test runs the scripts in a temporary folder, as a person would from
// the repository root. Run: node --test scripts/layers/test/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APPLY = path.join(HERE, '..', 'apply-corrections.mjs')
const BUILD = path.join(HERE, '..', '..', 'build-layers.mjs')

const ID1 = 'ir-01a2554f-7380-7b2c-8d3e-4f5a6b7c8d9e'
const ID2 = 'ir-01a2554f-7380-7b2c-8d3e-4f5a6b7c8d9f'
const ID3 = 'ir-01a2554f-7380-7b2c-8d3e-4f5a6b7c8da0'

const CONFIG = [
  { key: 'writers', name: 'Writers', icon: 'pen', color: '#000000', ink: '#ffffff', description: 'Curated.', source: 'hand placement', licence: 'MIT (this project)', attribution: 'Hand placed.', curated: true },
  { key: 'plaques', name: 'Plaques', icon: 'plaque', color: '#1d4f91', ink: '#ffffff', description: 'Plaques.', source: 'Open Plaques', licence: 'CC BY-SA 4.0', attribution: 'Open Plaques contributors.' },
  { key: 'warmemorials', name: 'War memorials', icon: 'poppy', color: '#aa0000', ink: '#ffffff', description: 'Memorials.', source: 'OSM', licence: 'ODbL 1.0', claims: { from: ['plaques'], name: 'war memorial' } },
]
const SOURCES = {
  writers: [{ id: 'wordsworth-house', name: "Wordsworth's house", ll: [54.6644, -3.3655], src: 'hand' }],
  plaques: [{ id: 'p1', name: 'Blue plaque, Ada Lovelace', ll: [51.50729, -0.12759], src: 'openplaques 1201' }],
  warmemorials: [{ id: 'w1', name: 'Village cross', ll: [54.2, -2.9], src: 'osm node 77' }],
}

function tree({ appPlaces, input, sources = SOURCES } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-places-'))
  const w = (rel, v) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 1) + '\n')
  }
  w('scripts/layers.config.json', CONFIG)
  for (const [k, v] of Object.entries(sources)) w(`scripts/work/layers/${k}.json`, v)
  w('scripts/layers/overrides.json', {})
  if (appPlaces !== undefined) w('scripts/layers/app-places.json', appPlaces)
  if (input !== undefined) w('corrections.json', input)
  fs.mkdirSync(path.join(dir, 'data', 'layers'), { recursive: true })
  return dir
}

const run = (dir, script, args = []) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' })
const appFile = (dir) => {
  const f = path.join(dir, 'scripts', 'layers', 'app-places.json')
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined
}
const built = (dir, layer) => ['1', '2'].flatMap((t) => {
  const f = path.join(dir, 'data', 'layers', `${layer}-${t}.json`)
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []
})
const manifest = (dir) => Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'layers.json'), 'utf8')).map((m) => [m.key, m]))

const file = (places, removed) => ({ app: 'Interesting Rocks', site: 'https://rocks.example.org', exported: '2026-12-12T10:00:00.000Z', version: 3, changes: [],
  ...(places ? { places } : {}), ...(removed ? { removed } : {}) })
const P1 = { id: ID1, layer: 'plaques', name: 'Harbour wall plaque', ll: [54.12345, -3.23456], about: 'Brass plaque left of the harbour steps.', added: '2026-12-12' }

test('DB-PLACE-01 apply-corrections writes places into app-places.json by id, idempotent, updates changed values, deletes removed ones; a bad id, layer, position or name is skipped; without --write nothing is written; a file with neither key never touches it [REQ-23]', () => {
  const bad = [
    { ...P1, id: 'plaques-12' }, { ...P1, id: ID2, layer: 'castles' }, { ...P1, id: ID2, ll: [48.85, 2.35] }, { ...P1, id: ID2, name: '  \n ' },
  ]
  const dir = tree({ appPlaces: {}, input: file([P1, ...bad]) })
  let r = run(dir, APPLY, ['corrections.json'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(appFile(dir), {}, 'without --write nothing is written')
  assert.match(r.stdout, /1 change\(s\) of places added through the app would be written/)
  r = run(dir, APPLY, ['corrections.json', '--write'])
  assert.equal(r.status, 0, r.stderr)
  const lines = r.stdout.split('\n')
  for (const want of [
    `+ app place ${ID1} Harbour wall plaque: added`, '- app place plaques-12: not an id of a place added through the app, skipped',
    `- app place ${ID2}: not a layer of the map, skipped`, `- app place ${ID2}: outside the map's area, skipped`, `- app place ${ID2}: no usable name, skipped`,
  ]) assert.ok(lines.includes(want), `printed ${want}\n${r.stdout}`)
  const { id, ...entry } = P1
  assert.deepEqual(appFile(dir), { [ID1]: entry })
  const text = fs.readFileSync(path.join(dir, 'scripts', 'layers', 'app-places.json'), 'utf8')

  // The same file again: already there, the file byte for byte the same.
  r = run(dir, APPLY, ['corrections.json', '--write'])
  assert.ok(r.stdout.includes(`- app place ${ID1} Harbour wall plaque: already there`), r.stdout)
  assert.equal(fs.readFileSync(path.join(dir, 'scripts', 'layers', 'app-places.json'), 'utf8'), text)

  // New values: updated. A removal: deleted; one not there says so.
  fs.writeFileSync(path.join(dir, 'corrections.json'), JSON.stringify(file([{ ...P1, name: 'Harbour plaque', about: undefined }, { ...P1, id: ID2, name: 'Second' }])))
  r = run(dir, APPLY, ['corrections.json', '--write'])
  assert.ok(r.stdout.includes(`+ app place ${ID1} Harbour plaque: updated`), r.stdout)
  assert.deepEqual(Object.keys(appFile(dir)), [ID1, ID2])
  assert.equal(appFile(dir)[ID1].about, undefined)
  fs.writeFileSync(path.join(dir, 'corrections.json'), JSON.stringify(file(null, [{ id: ID1, layer: 'plaques' }, { id: ID3, layer: 'plaques' }])))
  r = run(dir, APPLY, ['corrections.json', '--write'])
  assert.ok(r.stdout.includes(`- app place ${ID1}: removed`) && r.stdout.includes(`- app place ${ID3}: not there`), r.stdout)
  assert.deepEqual(Object.keys(appFile(dir)), [ID2])

  // A version 2 file (no places, no removed) neither reads nor writes it, even when it is not there.
  const old = tree({ input: { app: 'Interesting Rocks', version: 2, exported: '2026-12-12T10:00:00.000Z', changes: [] } })
  r = run(old, APPLY, ['corrections.json', '--write'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(appFile(old), undefined)
  assert.ok(!r.stdout.includes('app'), r.stdout)

  // --app-places writes elsewhere.
  const other = tree({ appPlaces: {}, input: file([P1]) })
  r = run(other, APPLY, ['corrections.json', '--write', '--app-places', 'elsewhere.json'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(appFile(other), {})
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(other, 'elsewhere.json'), 'utf8'))), [ID1])
})

// Tier 1 (a highlight) in every layer, as a curated layer's places are: each was checked by hand on the review page. As
// tier 2 an accepted place was hidden by "Highlights only", which is on by default: after the data update its sender's
// square pin went (the data holds it) and no ordinary pin came, so the sender no longer saw their own place on the map or
// in the list, nor did anybody else (found by BE-PLACE-04, 10 December 2026).
test('DB-PLACE-02 the build adds app places to their layer under their ir- id, never claimed, tier 1 in a bulk layer as in a curated one, the attribution extended; a layer with none is unchanged [REQ-23][REQ-13]', () => {
  const { id, ...entry } = P1
  const dir = tree({
    appPlaces: {
      [ID1]: entry,
      [ID2]: { layer: 'plaques', name: 'Harbour war memorial plaque', ll: [54.3, -3.3], added: '2026-12-12' },
      [ID3]: { layer: 'writers', name: 'Bench of a poet', ll: [54.5, -3.1], added: '2026-12-13' },
    },
  })
  const r = run(dir, BUILD)
  assert.equal(r.status, 0, r.stderr)
  const plaques = built(dir, 'plaques')
  const p1 = plaques.find((x) => x.id === ID1)
  assert.ok(p1, 'the added plaque is built')
  assert.equal(p1.tier, 1, 'an accepted place is a highlight, shown with "Highlights only"')
  assert.equal(plaques.find((x) => x.name === 'Blue plaque, Ada Lovelace')?.tier, 2, 'the layer\'s own places keep the usual rule (no photo: tier 2)')
  assert.equal(p1.about, 'Brass plaque left of the harbour steps.')
  assert.deepEqual(p1.ll, [54.12345, -3.23456])
  assert.equal(p1.src, `interesting-rocks ${ID1}`)
  assert.ok(plaques.find((x) => x.id === ID2), 'a war memorial name added as a plaque is not claimed by war memorials')
  assert.ok(!built(dir, 'warmemorials').some((x) => x.id === ID2))
  assert.ok(built(dir, 'writers').find((x) => x.id === ID3 && x.tier === 1), 'a curated layer keeps the ir- id')
  const m = manifest(dir)
  assert.equal(m.plaques.attribution, 'Open Plaques contributors. Places added through Interesting Rocks (CC0).')
  assert.equal(m.writers.attribution, 'Hand placed. Places added through Interesting Rocks (CC0).')
  assert.equal(m.warmemorials.attribution, undefined)
  assert.equal(m.plaques.fetched, undefined, 'the day a place was added is not a fetch of the layer')

  // Built again with no app places: the layer is as it was without them.
  const plain = tree({ appPlaces: {} })
  run(plain, BUILD)
  assert.equal(manifest(plain).plaques.attribution, 'Open Plaques contributors.')
  assert.deepEqual(built(plain, 'plaques').map((x) => x.id), ['op-1201'])
})

test('DB-PLACE-03 an app place within 50 m of a record of its layer with the same name is left out and the alias line printed [REQ-23]', () => {
  const dir = tree({
    appPlaces: {
      [ID1]: { layer: 'plaques', name: 'Ada Lovelace blue plaque', ll: [51.5075, -0.1276], added: '2026-12-12' },
      [ID2]: { layer: 'plaques', name: 'Ada Lovelace blue plaque', ll: [51.5100, -0.1276], added: '2026-12-12' },
    },
  })
  const r = run(dir, BUILD)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(r.stdout.includes(`!! app place ${ID1} is now op-1201: add "${ID1}": "op-1201" to scripts/layers/id-aliases.json`), r.stdout)
  const ids = built(dir, 'plaques').map((x) => x.id)
  assert.ok(!ids.includes(ID1), 'the duplicate is left out')
  assert.ok(ids.includes(ID2), 'the same name 300 m away stays')
})

test('DB-PLACE-04 an ir- id from any other source fails the build [REQ-23]', () => {
  for (const sources of [
    { ...SOURCES, writers: [...SOURCES.writers, { id: 'ir-made-up', name: 'Not from the app', ll: [54.5, -3.0], src: 'hand' }] },
    { ...SOURCES, plaques: [...SOURCES.plaques, { id: 'x', name: 'Forged', ll: [54.5, -3.0], src: `interesting-rocks ${ID1}` }] },
  ]) {
    const dir = tree({ appPlaces: {}, sources })
    const r = run(dir, BUILD)
    assert.notEqual(r.status, 0, 'the build must fail')
    assert.match(r.stderr, /only a place added through the app may have/)
  }
})
