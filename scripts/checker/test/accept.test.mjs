// Accepting part of a run, and undoing accepts: an accept that changes other layers through claims needs their
// alarms named too; accepts are undone newest first, and not over files changed since. Command line against a
// small fixture repository (test/fixtures/repo.mjs). No network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { makeRepo, cli, latest, report, rec } from './fixtures/repo.mjs'

function snapshot(repo) {
  const out = {}
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (path.relative(repo, p).startsWith(path.join('scripts', 'work', 'checker'))) continue
      if (e.isDirectory()) walk(p)
      else out[path.relative(repo, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    }
  }
  walk(repo)
  return out
}
const count = (f, key) => JSON.parse(fs.readFileSync(path.join(f.repo, 'data', 'layers.json'), 'utf8')).find((l) => l.key === key)?.count

test('accept --layers refuses while an alarm on another layer the accept changes (claims) is not named', () => {
  // memorials claims every place named "war memorial" from stones.
  const stones = Array.from({ length: 200 }, (_, i) => rec(i + 1, i < 15 ? { name: `War Memorial ${i + 1}`, kind: 'Memorial' } : {}))
  const memorials = Array.from({ length: 5 }, (_, i) => rec(900 + i, { name: `Cross ${i}`, kind: 'Memorial', ll: [52 + i / 100, -2] }))
  const f = makeRepo({ keys: { stones, memorials }, layers: { memorials: { claims: { from: ['stones'], name: '\\bwar memorial\\b' } } } })
  assert.deepEqual([count(f, 'stones'), count(f, 'memorials')], [185, 20])
  // Upstream renames the 15: memorials would lose them.
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify(stones.map((r, i) => (i < 15 ? { ...r, name: `Obelisk ${i + 1}` } : r))))
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  assert.ok(report(f).findings.alarms.some((a) => a.code === 'loss:layer:memorials'))
  const before = snapshot(f.repo)
  const r = cli(f, ['accept', latest(f), '--layers', 'stones'])
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /also changes memorials/)
  assert.match(r.stderr, /loss:layer:memorials/)
  assert.deepEqual(snapshot(f.repo), before, 'a refused accept changes nothing')
  assert.ok(!fs.existsSync(path.join(f.repo, 'scripts/work/checker/accepts')) || fs.readdirSync(path.join(f.repo, 'scripts/work/checker/accepts')).length === 0, 'and leaves no backup to undo')
  const ok = cli(f, ['accept', latest(f), '--layers', 'stones', '--alarm', 'loss:layer:memorials'])
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /Other layers changed with them .*: memorials/)
  assert.deepEqual([count(f, 'stones'), count(f, 'memorials')], [200, 5])
})

test('undo goes newest first, refuses an older accept, and puts back exactly what was there', () => {
  const stones = Array.from({ length: 50 }, (_, i) => rec(i + 1))
  const wells = Array.from({ length: 50 }, (_, i) => rec(100 + i, { name: `Well ${i}`, kind: 'Holy well', ll: [52 + i / 100, -2] }))
  const f = makeRepo({ keys: { stones, wells } })
  const start = snapshot(f.repo)
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify([...stones, rec(60)]))
  fs.writeFileSync(path.join(f.up, 'wells.json'), JSON.stringify([...wells, rec(160, { name: 'Well new', kind: 'Holy well', ll: [52.6, -2] })]))
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  const run = latest(f)
  const a1 = cli(f, ['accept', run, '--layers', 'stones'])
  const id1 = /undo (\S+)/.exec(a1.stdout)[1]
  const mid = snapshot(f.repo)
  const a2 = cli(f, ['accept', run, '--layers', 'wells'])
  const id2 = /undo (\S+)/.exec(a2.stdout)[1]
  const older = cli(f, ['undo', id1])
  assert.equal(older.status, 1)
  assert.match(older.stderr, new RegExp(`not the newest accept; undo the later ones first.*${id2}`))
  assert.equal(cli(f, ['undo']).status, 0)
  assert.deepEqual(snapshot(f.repo), mid, 'the second accept is undone exactly')
  const u = cli(f, ['undo', id1])
  assert.equal(u.status, 0, u.stderr)
  assert.deepEqual(snapshot(f.repo), start, 'and then the first')
  assert.equal(cli(f, ['undo']).status, 1)
})

test('undo refuses when a file changed since the accept (a rebuild, a refresh or a hand edit)', () => {
  const stones = Array.from({ length: 50 }, (_, i) => rec(i + 1))
  const f = makeRepo({ keys: { stones } })
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify([...stones, rec(60)]))
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  assert.equal(cli(f, ['accept', latest(f)]).status, 0)
  const layers = path.join(f.repo, 'data', 'layers.json')
  const edited = fs.readFileSync(layers, 'utf8').replace('Layer stones', 'Layer of stones')
  fs.writeFileSync(layers, edited)
  const r = cli(f, ['undo'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /files changed since accept .*data\/layers\.json/)
  assert.equal(fs.readFileSync(layers, 'utf8'), edited, 'nothing was overwritten')
})
