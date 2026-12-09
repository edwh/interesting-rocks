// A layer that is not checked because its inputs are private (the writers' layer): its work file holds a field
// derived from those inputs that the build never publishes. The checker keeps no copy of that file and never writes
// the field anywhere, an accepted copy an earlier version kept is removed, and the build in the copy still sees the
// layer's public fields. Command line against a small fixture repository (test/fixtures/repo.mjs). No network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeRepo, setCommands, cli, toolDir, report, rec } from './fixtures/repo.mjs'
import { uncheckedSources, publicCopy } from '../lib/unchecked.mjs'

const filesUnder = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name))

test('a layer that is not checked: no copy of its work file is kept, its private field is written nowhere, and the build still has its places', () => {
  const stones = Array.from({ length: 20 }, (_, i) => rec(i + 1))
  const writers = [rec(500, { name: 'A Writer House', kind: 'Writer’s house', booksOwned: 7, ll: [52.5, -1.5] }), rec(501, { name: 'Another House', kind: 'Writer’s house', booksOwned: 3, ll: [52.6, -1.6] })]
  const f = makeRepo({ keys: { stones, writers }, settings: { notChecked: { writers: 'its inputs are private' } }, layers: { writers: { curated: true } } })
  assert.ok(!fs.readFileSync(path.join(f.repo, 'data', 'layers', 'writers-1.json'), 'utf8').includes('booksOwned'), 'the build never publishes the field')
  // The stones fetch also copies out what the copy of the repository holds for the writers' layer.
  const seen = path.join(f.up, 'seen-writers.json')
  const command = `node scripts/fetchers/fetch.mjs stones && (cp scripts/work/layers/writers.json ${seen} || true)`
  f.settings.jobs = [{ name: 'stones', commands: [command], writes: ['stones'], intervalDays: 7 }]
  setCommands(f, { stones: command })
  // A copy an earlier version of the checker kept, and its state.
  fs.mkdirSync(path.join(toolDir(f), 'baseline'), { recursive: true })
  fs.copyFileSync(path.join(f.repo, 'scripts', 'work', 'layers', 'writers.json'), path.join(toolDir(f), 'baseline', 'writers.json'))
  fs.writeFileSync(path.join(toolDir(f), 'state.json'), JSON.stringify({ jobs: {}, sources: { writers: { workHash: 'x' } }, osm: {}, candidates: {} }))

  const r = cli(f, ['run', '--no-judge'])
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.ok(!fs.existsSync(path.join(toolDir(f), 'baseline', 'writers.json')), 'the kept copy is removed')
  assert.ok(!JSON.parse(fs.readFileSync(path.join(toolDir(f), 'state.json'), 'utf8')).sources.writers, 'and its state')
  assert.match(fs.readFileSync(path.join(toolDir(f), 'notes.log'), 'utf8'), /removed the accepted copy of writers/)
  for (const file of filesUnder(toolDir(f))) assert.ok(!fs.readFileSync(file, 'utf8').includes('booksOwned'), `${path.relative(f.repo, file)} holds the private field`)
  // The copy of the repository had the layer's public fields only, and the build used them.
  const copy = JSON.parse(fs.readFileSync(seen, 'utf8'))
  assert.equal(copy.length, 2)
  assert.ok(copy.every((x) => !('booksOwned' in x) && x.name && x.ll && x.src))
  const rep = report(f)
  assert.equal(rep.findings.layers.find((l) => l.key === 'writers').status, 'not checked')
  assert.ok(!rep.findings.sources.some((s) => s.name === 'writers'))
  const built = JSON.parse(fs.readFileSync(path.join(toolDir(f), 'latest', 'build', 'layers.json'), 'utf8'))
  assert.equal(built.find((l) => l.key === 'writers').count, 2)
})

test('uncheckedSources: only sources no checked layer reads; publicCopy keeps the named fields only', () => {
  assert.deepEqual(uncheckedSources({ stones: ['stones'], writers: ['writers', 'shared'], plaques: ['shared'] }, { writers: 'private' }), { writers: ['writers'] })
  const fields = new Set(['id', 'name'])
  assert.deepEqual(publicCopy([{ id: 'a', name: 'A', booksOwned: 2 }], fields), [{ id: 'a', name: 'A' }])
  assert.deepEqual(publicCopy(null, fields), [])
})
