// Through the command line, from fixture sources to a finished report, then the judgement step with a stand-in for
// the AI, then accepting (refused while an alarm is unexamined), and undo. The fixture is a small repository in a
// temporary folder with three layers, fetch scripts that read local "upstream" files, and the real
// scripts/build-layers.mjs. No network; the clock is CHECKER_NOW.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..', '..', '..')
const CLI = path.join(REPO, 'scripts', 'checker', 'check.mjs')
const NOW = '2026-12-09T03:00:00.000Z'

const LAYER = (key, name, extra = {}) => ({ key, name, icon: 'star', color: '#e34948', ink: '#ffffff', family: 'old', description: `${name} in Britain.`,
  source: 'Fixture', licence: 'CC0', attribution: 'Fixture data.', defaultOn: true, fetch: `node scripts/fetchers/fetch.mjs ${key}`, ...extra })
const rec = (n, o = {}) => ({ id: `wd-q${n}`, name: `Stone ${n}`, ll: [54 + n / 100, -3], kind: 'Standing stone', src: `wikidata Q${n}`, fetched: '2026-11-21',
  photos: [{ src: `https://upload.example/${n}.jpg`, page: `https://commons.example/File:${n}.jpg`, license: 'CC0', artist: 'Ann' }], ...o })

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'checker-cli-'))
  const repo = path.join(root, 'repo')
  const up = path.join(root, 'upstream')
  for (const d of ['scripts/fetchers', 'scripts/layers', 'scripts/work/layers', 'scripts/work/raw', 'data/layers', 'scripts/checker']) fs.mkdirSync(path.join(repo, d), { recursive: true })
  fs.mkdirSync(up)
  fs.copyFileSync(path.join(REPO, 'scripts', 'build-layers.mjs'), path.join(repo, 'scripts', 'build-layers.mjs'))
  fs.copyFileSync(path.join(REPO, 'scripts', 'layers', 'stable-id.mjs'), path.join(repo, 'scripts', 'layers', 'stable-id.mjs'))
  fs.copyFileSync(path.join(REPO, 'scripts', 'layers', 'fuller.mjs'), path.join(repo, 'scripts', 'layers', 'fuller.mjs'))
  fs.writeFileSync(path.join(repo, 'scripts', 'layers.config.json'), JSON.stringify([LAYER('stones', 'Standing stones'), LAYER('wells', 'Holy wells'), LAYER('rocks', 'Rocks')], null, 1))
  fs.writeFileSync(path.join(repo, 'scripts', 'layers', 'overrides.json'), JSON.stringify({ stones: { 'wikidata Q3': { name: 'Stone Three' } } }))
  // A fetch script: copies the upstream file, or fails as the upstream says.
  fs.writeFileSync(path.join(repo, 'scripts', 'fetchers', 'fetch.mjs'), `import fs from 'node:fs'
const k = process.argv[2]
const up = ${JSON.stringify(up)}
if (fs.existsSync(up + '/' + k + '.fail')) { console.log('fetch failed ' + k + ': HTTP 503'); }
// Like some real fetch scripts, it caches into a raw folder it assumes exists.
fs.writeFileSync('scripts/work/raw/' + k + '/cache.json', '{}')
fs.writeFileSync('scripts/work/layers/' + k + '.json', fs.readFileSync(up + '/' + k + '.json'))
`)
  for (const k of ['stones', 'wells', 'rocks']) {
    fs.mkdirSync(path.join(repo, 'scripts', 'work', 'raw', k))
    fs.writeFileSync(path.join(repo, 'scripts', 'work', 'raw', k, 'old-cache.json'), '{"never":"copied"}')
  }
  const start = {
    stones: [rec(1), rec(2), rec(3), rec(4), rec(5)],
    wells: [rec(11, { name: 'Well 11', kind: 'Holy well' }), rec(12, { name: 'Well 12', kind: 'Holy well' })],
    rocks: Array.from({ length: 30 }, (_, i) => rec(100 + i, { name: `Rock ${i}`, kind: 'Tor' })),
  }
  for (const [k, v] of Object.entries(start)) {
    fs.writeFileSync(path.join(up, `${k}.json`), JSON.stringify(v))
    fs.writeFileSync(path.join(repo, 'scripts', 'work', 'layers', `${k}.json`), JSON.stringify(v))
  }
  // The published data: the real build run on the starting files.
  const b = spawnSync(process.execPath, ['scripts/build-layers.mjs'], { cwd: repo, encoding: 'utf8' })
  assert.equal(b.status, 0, b.stderr)
  const config = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts', 'checker', 'checker.config.json'), 'utf8'))
  Object.assign(config, {
    load: { max: 1e9, waitMinutes: 0, everyMinutes: 1 },
    osm: null,
    appBuild: { script: path.join(HERE, 'fixtures', 'fake-app-build.mjs'), baseline: 'scripts/app/baseline.json', maxRounds: 5 },
    judge: { enabled: false, onTimer: false, command: process.execPath, prefixArgs: [path.join(HERE, 'fixtures', 'fake-claude.mjs')], model: 'sonnet', maxItems: 60, maxCalls: 3, timeoutSeconds: 20 },
    notChecked: {}, excludedCommands: {}, curatedArtists: {}, buildSeeds: [],
    jobs: ['stones', 'wells', 'rocks'].map((k) => ({ name: k, commands: [`node scripts/fetchers/fetch.mjs ${k}`], writes: [k], intervalDays: 7 })),
  })
  const cfg = path.join(repo, 'scripts', 'checker', 'checker.config.json')
  fs.writeFileSync(cfg, JSON.stringify(config, null, 1))
  return { root, repo, up, cfg }
}

function snapshot(repo) {
  const out = {}
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      const rel = path.relative(repo, p)
      if (rel.startsWith(path.join('scripts', 'work', 'checker'))) continue
      if (e.isDirectory()) walk(p)
      else out[rel] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    }
  }
  walk(repo)
  return out
}

const cli = (f, args, env = {}) => spawnSync(process.execPath, [CLI, ...args, '--repo', f.repo, '--config', f.cfg], { encoding: 'utf8', env: { ...process.env, CHECKER_NOW: NOW, ...env } })
const toolDir = (f) => path.join(f.repo, 'scripts', 'work', 'checker')
const report = (f, name) => JSON.parse(fs.readFileSync(path.join(toolDir(f), 'runs', name, 'report.json'), 'utf8'))

function changeUpstream(f) {
  const s = JSON.parse(fs.readFileSync(path.join(f.up, 'stones.json'), 'utf8'))
  s[0].name = 'Stone One' // renamed (keeps a word)
  s[1].ll = [54.03, -3] // moved about 1.1 km
  s[2].name = 'Stone Three' // the source catches up with the owner's correction
  s.splice(3, 1) // Stone 4 removed
  s.push(rec(6)) // added
  s[3].fetched = '2026-12-09' // a new fetch date means nothing
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify(s))
  fs.writeFileSync(path.join(f.up, 'rocks.fail'), '')
}

test('from fixture sources to a finished report, with nothing outside the checker folder changed', () => {
  const f = fixture()
  changeUpstream(f)
  const before = snapshot(f.repo)
  const r = cli(f, ['run', '--no-judge'])
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.deepEqual(snapshot(f.repo), before, 'the working tree is unchanged')
  const name = fs.readFileSync(path.join(toolDir(f), 'LATEST'), 'utf8').trim()
  assert.equal(name, '2026-12-09-0300')
  assert.ok(fs.lstatSync(path.join(toolDir(f), 'latest')).isSymbolicLink())
  const rep = report(f, name)
  const src = Object.fromEntries(rep.findings.sources.map((s) => [s.name, s]))
  assert.equal(src.stones.status, 'checked')
  assert.deepEqual([src.stones.counts.added, src.stones.counts.removed, src.stones.counts.changed], [1, 1, 3])
  assert.equal(src.wells.counts.changed, 0)
  assert.equal(src.rocks.status, 'failed')
  assert.equal(src.rocks.changes.length, 0, 'a failed source never becomes removals')
  const lay = Object.fromEntries(rep.findings.layers.map((l) => [l.key, l]))
  assert.equal(lay.rocks.status, 'not checked')
  assert.equal(lay.rocks.changes.length, 0)
  assert.equal(lay.stones.counts.removed, 1)
  assert.equal(lay.stones.changes.find((c) => c.kind === 'removed').mark.verdict, 'orphaned')
  assert.ok(rep.findings.alarms.some((a) => a.code === 'failed:rocks'))
  const caught = src.stones.changes.find((c) => c.override)
  assert.equal(caught.override.case, 'caught-up')
  assert.ok(rep.findings.judgement.some((j) => j.case === 'override'))
  const md = fs.readFileSync(path.join(toolDir(f), 'runs', name, 'report.md'), 'utf8')
  assert.match(md, /## Alarms \(1\)/)
  assert.match(md, /failed:rocks/)
  assert.ok(!fs.existsSync(path.join(toolDir(f), 'runs', name, 'tree')), 'the copy of the repository is removed')
  assert.ok(fs.existsSync(path.join(toolDir(f), 'runs', name, 'sources', 'stones.json')))
  assert.ok(!fs.existsSync(path.join(toolDir(f), 'runs', name, 'sources', 'rocks.json')))

  // The same inputs give the same bytes: a second checker folder, the same clock.
  const again = cli(f, ['run', '--no-judge', '--force', 'all', '--tool-dir', 'scripts/work/checker/second'])
  assert.equal(again.status, 0, again.stderr)
  const a = fs.readFileSync(path.join(toolDir(f), 'runs', name, 'report.json'), 'utf8')
  const b = fs.readFileSync(path.join(toolDir(f), 'second', 'runs', name, 'report.json'), 'utf8')
  assert.equal(JSON.stringify(JSON.parse(a).findings), JSON.stringify(JSON.parse(b).findings))

  // A second run inside the interval fetches nothing.
  const later = cli(f, ['run', '--no-judge'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' })
  assert.equal(later.status, 0, later.stderr)
  const rep2 = report(f, '2026-12-10-0300')
  assert.equal(rep2.findings.sources.find((s) => s.name === 'stones').status, 'not due')
  assert.equal(rep2.findings.sources.find((s) => s.name === 'rocks').status, 'not due')

  // The judgement step with the stand-in: advice is written beside the rule's finding.
  const j = cli(f, ['judge', name])
  assert.equal(j.status, 0, j.stderr)
  const md2 = fs.readFileSync(path.join(toolDir(f), 'runs', name, 'report.md'), 'utf8')
  assert.match(md2, /AI: Stand-in verdict on override\. \(yes; stand-in-model, 2026-12-09\)/)
  const rep3 = report(f, name)
  assert.ok(Object.values(rep3.judgements).every((v) => v.model === 'stand-in-model'))
  assert.deepEqual(rep3.findings, rep.findings, 'the advice never changes the findings')

  // Accepting: refused while the alarm is unexamined; then only the stones layer; then undo restores every byte.
  const refused = cli(f, ['accept', name])
  assert.equal(refused.status, 1)
  assert.match(refused.stderr + refused.stdout, /failed:rocks/)
  assert.deepEqual(snapshot(f.repo), before, 'a refused accept changes nothing')
  const ok = cli(f, ['accept', name, '--layers', 'stones'])
  assert.equal(ok.status, 0, ok.stderr + ok.stdout)
  const work = JSON.parse(fs.readFileSync(path.join(f.repo, 'scripts', 'work', 'layers', 'stones.json'), 'utf8'))
  assert.ok(work.some((x) => x.name === 'Stone One'))
  const built = JSON.parse(fs.readFileSync(path.join(f.repo, 'data', 'layers.json'), 'utf8'))
  assert.equal(built.find((l) => l.key === 'stones').count, 5)
  assert.equal(fs.readFileSync(path.join(f.repo, 'scripts', 'work', 'layers', 'rocks.json'), 'utf8'), fs.readFileSync(path.join(f.up, 'rocks.json'), 'utf8'))
  const u = cli(f, ['undo'])
  assert.equal(u.status, 0, u.stderr + u.stdout)
  assert.deepEqual(snapshot(f.repo), before, 'undo restores every byte')
  const twice = cli(f, ['undo'])
  assert.equal(twice.status, 1, 'nothing left to undo')
})

test('naming the alarm lets the whole run be accepted; the failed source keeps its old file', () => {
  const f = fixture()
  changeUpstream(f)
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  const name = fs.readFileSync(path.join(toolDir(f), 'LATEST'), 'utf8').trim()
  const rocksBefore = fs.readFileSync(path.join(f.repo, 'scripts', 'work', 'layers', 'rocks.json'))
  const ok = cli(f, ['accept', name, '--alarm', 'failed:rocks'])
  assert.equal(ok.status, 0, ok.stderr + ok.stdout)
  assert.deepEqual(fs.readFileSync(path.join(f.repo, 'scripts', 'work', 'layers', 'rocks.json')), rocksBefore)
  // The accepted files are the new starting point: the next check finds no change in stones.
  const next = cli(f, ['run', '--no-judge', '--force', 'stones'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' })
  assert.equal(next.status, 0, next.stderr)
  const s = report(f, '2026-12-10-0300').findings.sources.find((x) => x.name === 'stones')
  assert.deepEqual([s.status, s.counts.added, s.counts.removed, s.counts.changed], ['checked', 0, 0, 0])
})

test('a working file changed by hand since the check makes accept refuse', () => {
  const f = fixture()
  changeUpstream(f)
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  const name = fs.readFileSync(path.join(toolDir(f), 'LATEST'), 'utf8').trim()
  fs.writeFileSync(path.join(f.repo, 'scripts', 'work', 'layers', 'stones.json'), '[]')
  const r = cli(f, ['accept', name, '--layers', 'stones'])
  assert.equal(r.status, 1)
  assert.match(r.stderr + r.stdout, /changed since/)
})

test('a second check while one holds the lock stops at once and says so', () => {
  const f = fixture()
  fs.mkdirSync(toolDir(f), { recursive: true })
  fs.writeFileSync(path.join(toolDir(f), 'lock'), JSON.stringify({ pid: process.pid, started: NOW }))
  const r = cli(f, ['run', '--no-judge'])
  assert.equal(r.status, 0)
  assert.match(r.stdout, /another check is running/)
  assert.ok(!fs.existsSync(path.join(toolDir(f), 'runs')))
})
