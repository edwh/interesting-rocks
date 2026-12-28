// The data of a release: a build that lacks a layer of the last release is refused, and data built elsewhere is taken only
// when every byte is right (scripts/app/release-data.mjs, docs/app/society-data.md).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fetchData, problemsOf } from './release-data.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-data-'))
const built = path.join(tmp, 'built')
let server, base, version
before(async () => {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(HERE, 'build-app-db.mjs'), '--fixture', 'v1', '--out', path.join(tmp, 'work'), '--bundle', built, '--quiet'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  version = JSON.parse(fs.readFileSync(path.join(built, 'manifest.json'), 'utf8')).dataVersion
  fs.renameSync(path.join(built, 'manifest.json'), path.join(built, `manifest-${version}.json`))
  server = http.createServer((q, s) => {
    const f = path.join(built, path.basename(q.url))
    if (!fs.existsSync(f)) return s.writeHead(404).end()
    s.end(fs.readFileSync(f))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}/data`
})
after(() => {
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('RD-01 a release may go out only with every layer of the last one, none a fifth smaller; more is fine', () => {
  const baseline = { layers: { rocks: { places: 100 }, tollhouses: { places: 2000 } } }
  const data = (o) => ({ layers: Object.entries(o).map(([key, count]) => ({ key, count })) })
  assert.deepEqual(problemsOf(data({ rocks: 80, tollhouses: 2100, wells: 5 }), baseline), [])
  assert.deepEqual(problemsOf(data({ rocks: 79 }), baseline), ['the layer rocks has 79 places, 100 in the last release', 'the layer tollhouses (2000 places) is not in it'])
})

test('RD-02 data built elsewhere arrives as it was built, and is known by its version', async () => {
  const out = path.join(tmp, 'got')
  const m = await fetchData(version, base, out)
  assert.equal(m.dataVersion, version)
  assert.deepEqual(fs.readdirSync(out).sort(), ['manifest.json', m.db.file, m.points.file].sort())
})

test('RD-03 a wrong name, a missing version, another version\'s manifest or one changed byte is refused', async () => {
  const out = path.join(tmp, 'bad')
  await assert.rejects(fetchData('../../etc', base, out), /not a data version/)
  await assert.rejects(fetchData('2020-01-01.1.00000000', base, out), /HTTP 404/)
  const name = path.join(built, `manifest-${version}.json`)
  const other = `${version.slice(0, -8)}${'0'.repeat(8)}`
  fs.copyFileSync(name, path.join(built, `manifest-${other}.json`))
  await assert.rejects(fetchData(other, base, out), new RegExp(`is of ${version.replace(/\./g, '\\.')}`))
  const db = path.join(built, JSON.parse(fs.readFileSync(name, 'utf8')).db.file)
  const good = fs.readFileSync(db)
  const bad = Buffer.from(good)
  bad[bad.length >> 1] ^= 1
  fs.writeFileSync(db, bad)
  await assert.rejects(fetchData(version, base, out), /F-14/)
  fs.writeFileSync(db, good)
})

test('RD-04 the repository\'s own data, which has no Society records, is not a release\'s', () => {
  const public_ = JSON.parse(fs.readFileSync(path.join(HERE, 'baseline.json'), 'utf8'))
  const release = JSON.parse(fs.readFileSync(path.join(HERE, 'baseline-society.json'), 'utf8'))
  const manifest = { layers: Object.entries(public_.layers).map(([key, l]) => ({ key, count: l.places })) }
  assert.equal(problemsOf(manifest, release).filter((p) => /milestones|boundarystones|waysidecrosses|tollhouses/.test(p)).length, 4)
})
