// Guards no earlier test could fail on (review F15): each test here fails when the guard it names is taken out.
// Accept and undo (a starting point changed by a later accept, a failing build, data files an accept made), the AI
// step's spending cap and the AI step inside a run, the accepted copy standing in for a source that failed or was not
// due, pruning of old runs, the time limit stopping what a command started, the request-counting proxy, the pairing of
// a same-name place under a new source record, the fetch commands' environment, and a working file changed by hand.
// Command line against small fixture repositories (test/fixtures/repo.mjs) and units. No network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import net from 'node:net'
import http from 'node:http'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { makeRepo, setCommands, cli, toolDir, latest, report, rec } from './fixtures/repo.mjs'
import { claudeRunner } from '../lib/judge.mjs'
import { runCommand } from '../lib/run-command.mjs'
import { startCountingProxy } from '../lib/requests.mjs'
import { compareSets } from '../lib/compare.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FAKE_CLAUDE = path.join(HERE, 'fixtures', 'fake-claude.mjs')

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
const stones = (n = 20) => Array.from({ length: n }, (_, i) => rec(i + 1))
const upstream = (f, key, records) => fs.writeFileSync(path.join(f.up, `${key}.json`), JSON.stringify(records))
const built = (f, run = latest(f)) => JSON.parse(fs.readFileSync(path.join(toolDir(f), 'runs', run, 'build', 'layers.json'), 'utf8'))
const count = (manifest, key) => manifest.find((l) => l.key === key)?.count

test('accept refuses a run whose starting point a later accept has changed', () => {
  const f = makeRepo({ keys: { stones: stones() } })
  upstream(f, 'stones', [...stones(), rec(30)])
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  const first = latest(f)
  upstream(f, 'stones', [...stones(), rec(30), rec(31)])
  assert.equal(cli(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' }).status, 0)
  assert.equal(cli(f, ['accept', latest(f)]).status, 0)
  const before = snapshot(f.repo)
  const r = cli(f, ['accept', first])
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /starting point of stones changed since run/)
  assert.deepEqual(snapshot(f.repo), before)
})

test('accept with a failing build puts every file back and keeps no backup', () => {
  const f = makeRepo({ keys: { stones: stones() } })
  upstream(f, 'stones', [...stones(), rec(30)])
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  const build = path.join(f.repo, 'scripts', 'build-layers.mjs')
  fs.writeFileSync(build, fs.readFileSync(build, 'utf8').replace("fs.writeFileSync('data/layers.json'", "throw new Error('broken build'); fs.writeFileSync('data/layers.json'"))
  const before = snapshot(f.repo)
  const r = cli(f, ['accept', latest(f)])
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /failed, so everything was put back/)
  assert.deepEqual(snapshot(f.repo), before, 'every byte as it was')
  const accepts = path.join(toolDir(f), 'accepts')
  assert.ok(!fs.existsSync(accepts) || !fs.readdirSync(accepts).length)
})

test('undo removes the data files the accept made', () => {
  // No photos: every place is in tier 2. A new place with a photo makes the build write a tier-1 file.
  const f = makeRepo({ keys: { stones: stones() } })
  const start = snapshot(f.repo)
  assert.ok(!fs.existsSync(path.join(f.repo, 'data', 'layers', 'stones-1.json')))
  upstream(f, 'stones', [...stones(), rec(30, { photos: [{ src: 'https://upload.example/30.jpg', page: 'https://commons.example/File:30.jpg', license: 'CC0', artist: 'Ann' }] })])
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  assert.equal(cli(f, ['accept', latest(f)]).status, 0)
  assert.ok(fs.existsSync(path.join(f.repo, 'data', 'layers', 'stones-1.json')), 'the accept made a new data file')
  const u = cli(f, ['undo'])
  assert.equal(u.status, 0, u.stderr)
  assert.deepEqual(snapshot(f.repo), start, 'and undo removed it')
})

test('the claude call carries the spending cap', async () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guards-')), 'calls.jsonl')
  const run = claudeRunner({ command: process.execPath, prefixArgs: [FAKE_CLAUDE], model: 'sonnet', timeoutMs: 5000, env: { FAKE_MODE: 'good', FAKE_LOG: log }, maxBudgetUsd: 0.5 })
  const r = await run({ system: 'x', user: '<data>\n[]\n</data>' })
  assert.equal(r.ok, true)
  const args = JSON.parse(fs.readFileSync(log, 'utf8').split('\n')[0]).args
  assert.equal(args[args.indexOf('--max-budget-usd') + 1], '0.5')
})

test('the build in the copy uses the accepted copy of a source that failed or was not due, so its layer keeps its places', () => {
  const f = makeRepo({ keys: { stones: stones(), wells: Array.from({ length: 12 }, (_, i) => rec(100 + i, { name: `Well ${i}`, kind: 'Holy well', ll: [52 + i / 100, -2] })) } })
  const failing = 'node scripts/fetchers/fetch.mjs stones && exit 3'
  f.settings.jobs = [{ name: 'stones', commands: [failing], writes: ['stones'], intervalDays: 7 }, { name: 'wells', commands: ['node scripts/fetchers/fetch.mjs wells'], writes: ['wells'], intervalDays: 7 }]
  setCommands(f, { stones: failing })
  upstream(f, 'stones', stones(5)) // what the failing fetch leaves behind is not used
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  assert.equal(report(f).findings.sources.find((s) => s.name === 'stones').status, 'failed')
  assert.equal(count(built(f), 'stones'), 20, 'a failed source: its accepted copy')
  // The next day nothing is due: both layers are built from their accepted copies.
  assert.equal(cli(f, ['run', '--no-judge'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' }).status, 0)
  assert.equal(report(f).findings.sources.find((s) => s.name === 'wells').status, 'not due')
  assert.deepEqual([count(built(f), 'stones'), count(built(f), 'wells')], [20, 12])
})

test('old runs are pruned after a run, oldest first, with a note', () => {
  const f = makeRepo({ keys: { stones: stones() }, settings: { keepRuns: 2 } })
  for (const old of ['2026-11-01-0300', '2026-11-08-0300', '2026-11-15-0300']) {
    fs.mkdirSync(path.join(toolDir(f), 'runs', old), { recursive: true })
    fs.writeFileSync(path.join(toolDir(f), 'runs', old, 'run.json'), '{"status":"complete"}')
  }
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  assert.deepEqual(fs.readdirSync(path.join(toolDir(f), 'runs')).sort(), ['2026-11-15-0300', '2026-12-09-0300'])
  assert.match(fs.readFileSync(path.join(toolDir(f), 'notes.log'), 'utf8'), /removed old runs: 2026-11-01-0300, 2026-11-08-0300/)
})

test('the time limit stops the command and everything it started', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guards-'))
  const pidFile = path.join(dir, 'grandchild')
  const t0 = Date.now()
  const r = await runCommand(`bash -c 'sleep 20 & echo $! > ${pidFile}; wait'`, { cwd: dir, env: process.env, timeoutMs: 800, logFile: path.join(dir, 'log') })
  assert.equal(r.timedOut, true)
  assert.ok(Date.now() - t0 < 8000, 'it did not wait for the command')
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  let alive = true
  for (let i = 0; i < 50 && alive; i++) {
    try { process.kill(pid, 0); await new Promise((res) => setTimeout(res, 100)) } catch { alive = false }
  }
  assert.equal(alive, false, 'the grandchild was stopped too')
})

test('the counting proxy counts each tunnel by host and passes the bytes through', async () => {
  const echo = net.createServer((s) => s.pipe(s))
  await new Promise((res) => echo.listen(0, '127.0.0.1', res))
  const proxy = await startCountingProxy()
  try {
    const { port } = new URL(proxy.url)
    for (let i = 0; i < 2; i++) {
      const got = await new Promise((res, rej) => {
        const req = http.request({ host: '127.0.0.1', port, method: 'CONNECT', path: `127.0.0.1:${echo.address().port}` })
        req.on('connect', (resp, sock) => { sock.write('ping'); sock.once('data', (d) => { sock.destroy(); res(String(d)) }) })
        req.on('error', rej)
        req.end()
      })
      assert.equal(got, 'ping')
    }
    assert.deepEqual(proxy.counts(), { '127.0.0.1': 2 })
  } finally {
    await proxy.close()
    echo.close()
  }
})

test('a run with the AI step on writes its verdicts into the report, and a failing tool leaves the check complete', () => {
  const judge = { enabled: true, onTimer: true, command: process.execPath, prefixArgs: [FAKE_CLAUDE], model: 'sonnet', maxItems: 60, maxCalls: 3, maxQueue: 200, timeoutSeconds: 20, maxBudgetUsd: 1 }
  const f = makeRepo({ keys: { stones: stones() }, settings: { judge } })
  upstream(f, 'stones', stones().map((r) => (r.id === 'wd-q1' ? { ...r, name: 'Granite Pillar' } : r))) // a rename that shares no word
  const failing = cli(f, ['run'], { FAKE_MODE: 'error' })
  assert.equal(failing.status, 0, failing.stderr + failing.stdout)
  assert.match(failing.stdout, /judgement: 0 verdicts in 1 calls; 1 items queued; call 1: exited with code 1/)
  const r = cli(f, ['run', '--force', 'all'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.match(fs.readFileSync(path.join(toolDir(f), 'latest', 'report.md'), 'utf8'), /AI: Stand-in verdict on rename\. \(no; stand-in-model/)
})

test('a place under a new source record with the same name 100 m away is one place, re-identified', () => {
  const before = [{ id: 'wd-q1', name: 'Old Mill Cave', ll: [54.54, -3.15], kind: 'Cave', src: 'wikidata Q1' }]
  const after = [{ id: 'osm-n7', name: 'Old Mill Cave', ll: [54.5409, -3.15], kind: 'Cave', src: 'osm node 7' }]
  const r = compareSets(before, after)
  assert.deepEqual([r.added.length, r.removed.length, r.pairs.length], [0, 0, 1])
  assert.equal(r.pairs[0].kind, 'reidentified')
})

test('a fetch command gets only the listed variables of the environment', () => {
  const f = makeRepo({ keys: { stones: stones() } })
  const command = `node scripts/fetchers/fetch.mjs stones && env > ${path.join(f.up, 'env.txt')}`
  f.settings.jobs = [{ name: 'stones', commands: [command], writes: ['stones'], intervalDays: 7 }]
  setCommands(f, { stones: command })
  assert.equal(cli(f, ['run', '--no-judge'], { PLANTED_TOKEN: 'secret-value' }).status, 0)
  const env = fs.readFileSync(path.join(f.up, 'env.txt'), 'utf8')
  assert.ok(!env.includes('PLANTED_TOKEN'), 'a variable not on the list is not passed')
  assert.match(env, /^PATH=/m)
})

test('a working file changed by hand since the last check is taken as the new starting point, with a note', () => {
  const f = makeRepo({ keys: { stones: stones() } })
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  // By hand: a new place in the working file, and the source has it too.
  const now = [...stones(), rec(40)]
  fs.writeFileSync(path.join(f.repo, 'scripts', 'work', 'layers', 'stones.json'), JSON.stringify(now))
  upstream(f, 'stones', now)
  assert.equal(cli(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' }).status, 0)
  const rep = report(f)
  const s = rep.findings.sources.find((x) => x.name === 'stones')
  assert.deepEqual([s.counts.before, s.counts.added], [21, 0])
  assert.ok(rep.run.notes.some((n) => /stones\.json changed outside the checker/.test(n)))
})

test('closing the proxy ends even with a tunnel still open on both sides', async () => {
  const far = net.createServer({ allowHalfOpen: true }, () => {})
  await new Promise((r) => far.listen(0, '127.0.0.1', r))
  const proxy = await startCountingProxy()
  const c = net.connect(Number(new URL(proxy.url).port), '127.0.0.1')
  c.on('error', () => {})
  c.write(`CONNECT 127.0.0.1:${far.address().port} HTTP/1.1\r\n\r\n`)
  await new Promise((r) => c.once('data', r))
  c.end()
  const t = Date.now()
  await proxy.close()
  assert.ok(Date.now() - t < 1500, `took ${Date.now() - t} ms`)
  far.close()
})

test('a command that ends while still waiting for something says so and fails', () => {
  const util = new URL('../lib/util.mjs', import.meta.url)
  const r = (main) => spawnSync(process.execPath, ['--input-type=module', '-e', `import { mustFinish } from ${JSON.stringify(String(util))}; mustFinish(${main})`], { encoding: 'utf8' })
  const never = r('new Promise(() => {})')
  assert.equal(never.status, 1)
  assert.match(never.stderr, /ended before it had finished/)
  assert.deepEqual([r('Promise.resolve(0)').status, r('Promise.resolve(2)').status, r('Promise.reject(new Error("x"))').status], [0, 2, 1])
})
