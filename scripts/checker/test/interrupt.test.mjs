// A check that is interrupted: Ctrl-C or a stop while a fetch runs, a run killed outright (as the timer's limit does),
// a lock left with a fetch still running, and the run's own deadline. Each test runs the command line against a
// small fixture repository (test/fixtures/repo.mjs). No network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { makeRepo, setCommands, cli, cliAsync, toolDir, calls, latest, report, until, rec, NOW } from './fixtures/repo.mjs'
import { groupAlive } from '../lib/stop.mjs'
import { bootId } from '../lib/lock.mjs'

const keys = () => ({ stones: [rec(1), rec(2), rec(3)], wells: [rec(11, { name: 'Well 11' })], rocks: [rec(21, { name: 'Rock 21' })] })
const readLock = (f) => { try { return JSON.parse(fs.readFileSync(path.join(toolDir(f), 'lock'), 'utf8')) } catch { return null } }

test('Ctrl-C during a fetch stops the fetch, removes the copy, keeps the state and releases the lock', async () => {
  const f = makeRepo({ keys: keys(), commands: { wells: 'sleep 30; node scripts/fetchers/fetch.mjs wells' } })
  const child = cliAsync(f, ['run', '--no-judge'])
  const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })))
  // Once the wells job has begun (stones, before it, is quick), the lock names its fetch.
  const wellsLog = () => { const runs = path.join(toolDir(f), 'runs'); return fs.existsSync(runs) && fs.readdirSync(runs).some((r) => fs.existsSync(path.join(runs, r, 'logs', 'wells.log'))) }
  assert.ok(await until(() => wellsLog() && readLock(f)?.child), 'the lock names the fetch under way')
  const group = readLock(f).child
  assert.ok(groupAlive(group))
  child.kill('SIGINT') // what a terminal sends to the foreground process, and not to the fetch's own group
  const { code } = await exited
  assert.equal(code, 130)
  assert.ok(await until(() => !groupAlive(group), 3000), 'the fetch is stopped')
  assert.equal(readLock(f), null, 'the lock is released')
  const run = fs.readdirSync(path.join(toolDir(f), 'runs'))[0]
  assert.ok(!fs.existsSync(path.join(toolDir(f), 'runs', run, 'tree')), 'the copy is removed')
  const state = JSON.parse(fs.readFileSync(path.join(toolDir(f), 'state.json'), 'utf8'))
  assert.equal(state.jobs.stones.lastOk, true, 'the job finished before the stop is in the state')
  assert.match(fs.readFileSync(path.join(toolDir(f), 'notes.log'), 'utf8'), /stopped by SIGINT/)
})

test('a run taking over the lock of a killed run stops the fetch that run left running', async () => {
  const f = makeRepo({ keys: keys() })
  const orphan = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' })
  orphan.unref()
  fs.mkdirSync(toolDir(f), { recursive: true })
  fs.writeFileSync(path.join(toolDir(f), 'lock'), JSON.stringify({ pid: 2 ** 22 + 7, started: NOW, boot: bootId(), child: orphan.pid }))
  assert.ok(groupAlive(orphan.pid))
  const r = cli(f, ['run', '--no-judge'])
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!groupAlive(orphan.pid), 'the old fetch is stopped')
  assert.match(fs.readFileSync(path.join(toolDir(f), 'notes.log'), 'utf8'), /stopped the fetch \(process group \d+\) the earlier run left running/)
})

test('a run killed outright keeps the jobs it finished: the next run uses their results and does not fetch them again', () => {
  const k = keys()
  const f = makeRepo({ keys: k, commands: { wells: 'kill -KILL $PPID' } })
  // The source changed upstream: one place renamed, one added.
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify([rec(1, { name: 'Stone One' }), rec(2), rec(3), rec(4)]))
  const first = cli(f, ['run', '--no-judge'])
  assert.equal(first.signal, 'SIGKILL')
  assert.equal(calls(f, 'stones'), 1)
  assert.ok(fs.existsSync(path.join(toolDir(f), 'state.json')), 'the state is written after each job')
  setCommands(f, {})
  const second = cli(f, ['run', '--no-judge'])
  assert.equal(second.status, 0, second.stderr + second.stdout)
  assert.equal(calls(f, 'stones'), 1, 'stones is not fetched again')
  assert.equal(calls(f, 'wells'), 1)
  const s = report(f).findings.sources.find((x) => x.name === 'stones')
  assert.equal(s.status, 'checked')
  assert.deepEqual([s.counts.added, s.counts.changed], [1, 1])
  assert.ok(report(f).run.notes.some((n) => /stones: the result fetched by run 2026-12-09-0300/.test(n)))
  assert.ok(!fs.existsSync(path.join(toolDir(f), 'runs', '2026-12-09-0300', 'tree')), "the killed run's copy is removed")
  // Accepting the second run takes the resumed result.
  assert.equal(cli(f, ['accept', latest(f), '--layers', 'stones']).status, 0)
  assert.ok(JSON.parse(fs.readFileSync(path.join(f.repo, 'scripts/work/layers/stones.json'), 'utf8')).some((r) => r.name === 'Stone One'))
  // A third run has nothing left to resume.
  const state = JSON.parse(fs.readFileSync(path.join(toolDir(f), 'state.json'), 'utf8'))
  assert.ok(Object.values(state.sources).every((x) => !x.pending))
})

test("the run's own deadline: a fetch under way is stopped at it, later jobs are not started, and the report is still written", () => {
  const f = makeRepo({ keys: keys(), commands: { stones: 'sleep 20; node scripts/fetchers/fetch.mjs stones' }, settings: { deadlineHours: 1 / 3600 } })
  const t0 = Date.now()
  const r = cli(f, ['run', '--no-judge'], { CHECKER_NOW: '' }) // the real clock
  // Nothing could be checked in the time: a failed run (exit 1), with its report.
  assert.equal(r.status, 1, r.stderr + r.stdout)
  assert.match(r.stderr, /no source was checked \(stones: stopped \(time limit of the run\)\)/)
  assert.ok(Date.now() - t0 < 15000, 'it did not wait for the 20-second fetch')
  const rep = report(f)
  const by = Object.fromEntries(rep.findings.sources.map((s) => [s.name, s]))
  assert.equal(by.stones.status, 'not checked')
  assert.match(by.stones.reason, /limit of/)
  assert.equal(by.rocks.status, 'not checked')
  assert.equal(calls(f, 'rocks'), 0)
  const state = JSON.parse(fs.readFileSync(path.join(toolDir(f), 'state.json'), 'utf8'))
  assert.equal(state.jobs.stones, undefined, 'a job stopped by the deadline is due again')
})
