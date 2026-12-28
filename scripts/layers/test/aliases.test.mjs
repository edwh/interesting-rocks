// The alias file of the app's data (scripts/layers/aliases.mjs): a mark on a stone that is now the Milestone Society's record
// must land on that record, not on another stone near it. The records here are made up.
// Run: node --test scripts/layers/test/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { aliasesFor, metres, refOf } from '../aliases.mjs'

const AT = [52.5, -1.5]
const north = (m) => [AT[0] + m / 111195, AT[1]]
const old = (id, m, more = {}) => ({ id, name: 'Milestone', ll: north(m), layer: 'milestones', kind: 'Milestone', ...more })
const soc = (id, m, more = {}) => ({ id: `mss-${id}`, name: 'Milestone, A660', ll: north(m), layer: 'milestones', kind: 'Milestone', ...more })

test('ALIAS-01 a listed stone leads to the listed Society record near it, though another stone is nearer; without one, to the nearest', () => {
  const { aliases, lost } = aliasesFor(
    [old('nhle-1', 0), old('nhle-2', 5000)],
    [soc('yw_a', 14), soc('yw_b', 41, { grade: 'II' }), soc('yw_c', 5030), soc('yw_d', 5012)],
  )
  assert.deepEqual(aliases, { 'nhle-1': 'mss-yw_b', 'nhle-2': 'mss-yw_d' })
  assert.deepEqual(lost, [])
})

test('ALIAS-02 past 50 m, and up to 150 m, a listed stone needs a listed record, and an OpenStreetMap one a record of the same sort', () => {
  const { aliases, lost } = aliasesFor(
    [old('nhle-1', 0), old('nhle-2', 5000), old('osm-n1', 10000), old('osm-n2', 15000), old('osm-n3', 20000)],
    [soc('a', 120, { grade: 'II' }), soc('b', 5120), soc('c', 10074), soc('fp-d', 15074, { kind: 'Fingerpost', name: 'Fingerpost, Pool' }), soc('e', 20160)],
  )
  assert.deepEqual(aliases, { 'nhle-1': 'mss-a', 'osm-n1': 'mss-c' })
  assert.deepEqual(lost.map((r) => r.id), ['nhle-2', 'osm-n2', 'osm-n3'])
})

test('ALIAS-03 an id still in the data has no alias; one that lost or gained its layer\'s name leads to itself; other layers\' Society records never count', () => {
  const pump = { name: 'Pump and Milestone', ll: north(0), layer: 'village', kind: 'Pump' }
  const { aliases, lost } = aliasesFor(
    [{ ...pump, id: 'village-nhle-7' }, old('nhle-8', 5000), old('nhle-9', 9000)],
    [{ ...pump, id: 'nhle-7' }, old('nhle-8', 5000), { ...soc('th-x', 9010), layer: 'tollhouses' }],
  )
  assert.deepEqual(aliases, { 'village-nhle-7': 'nhle-7' })
  assert.deepEqual(lost.map((r) => r.id), ['nhle-9'])
})

test('ALIAS-04 the distance is in metres', () => {
  assert.ok(Math.abs(metres(AT, north(74)) - 74) < 0.5)
})

test('ALIAS-05 a place another layer took over leads to the record that holds its source now; one whose holder is not in the data stays without', () => {
  const mill = { name: 'Windmill at the ford', ll: north(0), layer: 'listed', kind: 'Windmill' }
  const { aliases, lost } = aliasesFor(
    [{ ...mill, id: 'nhle-7' }, { ...mill, id: 'hes-lb8' }, { ...mill, id: 'cadw-9' }],
    [{ ...mill, id: 'wd-q5', layer: 'mills', name: 'Ford Mill' }],
    { 'nhle 7': 'wd-q5', 'hes LB8': 'wd-q6' },
  )
  assert.deepEqual(aliases, { 'nhle-7': 'wd-q5' })
  assert.deepEqual(lost.map((r) => r.id), ['hes-lb8', 'cadw-9'])
})

test('ALIAS-06 an id gives its source record back, with or without the layer\'s name in front', () => {
  assert.deepEqual(
    [['nhle-7', 'listed'], ['listed-nhle-7', 'listed'], ['hes-lb21', 'listed'], ['cadw-3', 'listed'], ['wd-q42', 'mills'], ['op-9', 'plaques'], ['osm-w12', 'street'], ['angel-of-the-north', 'gormley']].map(([id, l]) => refOf(id, l)),
    ['nhle 7', 'nhle 7', 'hes LB21', 'cadw 3', 'wikidata Q42', 'openplaques 9', 'osm way 12', null],
  )
})

test('ALIAS-07 the ids of a release are kept with --keep, and the next data is compared with them: a Society record that left leads to what took its place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliases-'))
  try {
    const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'aliases.mjs')
    const run = (...args) => spawnSync(process.execPath, [tool, ...args], { cwd: dir, encoding: 'utf8' })
    const write = (records) => {
      fs.mkdirSync(path.join(dir, 'data/layers'), { recursive: true })
      fs.mkdirSync(path.join(dir, 'build'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'data/layers.json'), JSON.stringify([{ key: 'milestones', files: [{ file: 'data/layers/milestones-1.json' }] }]))
      fs.writeFileSync(path.join(dir, 'data/layers/milestones-1.json'), JSON.stringify(records))
      fs.writeFileSync(path.join(dir, 'build/ref-homes.json'), '{}')
    }
    write([soc('zz_test01', 0), soc('zz_test02', 5000)])
    assert.equal(run('--keep', '../x').status, 1)
    const keep = run('--keep', '0.11.0')
    assert.equal(keep.status, 0, keep.stderr)
    // the Society gives the first stone another number, in the next data
    write([soc('zz_test09', 3), soc('zz_test02', 5000)])
    fs.mkdirSync(path.join(dir, 'scripts/layers'), { recursive: true })
    const git = (...a) => assert.equal(spawnSync('git', a, { cwd: dir }).status, 0, a.join(' '))
    git('init', '-q')
    git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'none')
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { aliasesFor, recordsOf, KEPT } from ${JSON.stringify(tool)}; import fs from 'node:fs'; import zlib from 'node:zlib'; const old = JSON.parse(zlib.gunzipSync(fs.readFileSync(KEPT + '/0.11.0.json.gz')).toString()); console.log(JSON.stringify(aliasesFor(old, recordsOf((f) => fs.readFileSync(f, 'utf8'))).aliases))`], { cwd: dir, encoding: 'utf8' })
    assert.deepEqual(JSON.parse(r.stdout), { 'mss-zz_test01': 'mss-zz_test09' }, r.stderr)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
