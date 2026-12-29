// How build-layers.mjs applies scripts/layers/overrides.json (security review F67, F68; decision I-80): a correction
// changes the one record it is keyed to, never several that share its key, and two entries that one record answers to
// are merged instead of one hiding the other. Each test runs the build in a temporary folder, as a person would from the
// repository root. Run: node --test scripts/layers/test/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BUILD = path.join(HERE, '..', '..', 'build-layers.mjs')

const CONFIG = [
  { key: 'writers', name: 'Writers', icon: 'pen', color: '#000000', ink: '#ffffff', description: 'Curated.', source: 'hand placement', licence: 'MIT (this project)', attribution: 'Hand placed.', curated: true },
  { key: 'plaques', name: 'Plaques', icon: 'plaque', color: '#1d4f91', ink: '#ffffff', description: 'Plaques.', source: 'Open Plaques', licence: 'CC BY-SA 4.0', attribution: 'Open Plaques contributors.' },
]
const SOURCES = {
  writers: [
    { id: 'wordsworth-house', name: "Wordsworth's house", ll: [54.6644, -3.3655], src: 'hand list' },
    { id: 'dove-cottage', name: 'Dove Cottage', ll: [54.4592, -3.0166], src: 'hand list' },
  ],
  plaques: [{ id: 'p1', name: 'Blue plaque, Ada Lovelace', ll: [51.50729, -0.12759], src: 'openplaques 1201' }],
}

function build(overrides) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overrides-build-'))
  const w = (rel, v) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), JSON.stringify(v, null, 1) + '\n')
  }
  w('scripts/layers.config.json', CONFIG)
  for (const [k, v] of Object.entries(SOURCES)) w(`scripts/work/layers/${k}.json`, v)
  w('scripts/layers/overrides.json', overrides)
  fs.mkdirSync(path.join(dir, 'data', 'layers'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'build'), { recursive: true })
  const r = spawnSync(process.execPath, [BUILD], { cwd: dir, encoding: 'utf8' })
  const built = (layer) => ['1', '2'].flatMap((t) => {
    const f = path.join(dir, 'data', 'layers', `${layer}-${t}.json`)
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []
  })
  return { r, built }
}

test('ST-BUILD-01 build-layers F67 a correction under a src that several records share stops the build and names the key; under one record\'s id it changes that record only [REQ-10]', () => {
  let { r } = build({ writers: { 'hand list': { access: 'gone', date: '2026-12-08' } } })
  assert.notEqual(r.status, 0, 'the build went on')
  assert.match(r.stderr, /writers: the correction under "hand list" would change 2 records/)
  const b = build({ writers: { 'dove-cottage': { access: 'gone', date: '2026-12-08' } } })
  assert.equal(b.r.status, 0, b.r.stderr)
  const byId = Object.fromEntries(b.built('writers').map((x) => [x.id, x]))
  assert.equal(byId['dove-cottage'].access, 'gone')
  assert.notEqual(byId['wordsworth-house'].access, 'gone')
})

test('ST-BUILD-02 build-layers F68 two corrections that one record answers to (under its src and under its id) are merged, the older first [REQ-10]', () => {
  const { r, built } = build({ plaques: {
    'op-1201': { access: 'gone', about: 'Old words.', date: '2026-11-01' },
    'openplaques 1201': { about: 'New words.', date: '2026-12-08' },
  } })
  assert.equal(r.status, 0, r.stderr)
  const [p] = built('plaques')
  assert.equal(p.id, 'op-1201')
  assert.equal(p.access, 'gone', 'the older correction was hidden')
  assert.equal(p.about, 'New words.')
})
