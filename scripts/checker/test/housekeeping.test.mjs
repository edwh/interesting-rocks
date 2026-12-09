// The lock that stops two checks overlapping, the wait for a quieter machine, and the limits on kept runs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { acquireLock, releaseLock } from '../lib/lock.mjs'
import { waitForLoad, readLoadAverage } from '../lib/load.mjs'
import { pruneRuns } from '../lib/retain.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'checker-house-'))

test('the lock: a second run is refused while the first holds it; a lock left by a dead process is taken over', () => {
  const file = path.join(tmp(), 'lock')
  const now = new Date('2026-12-09T03:00:00Z')
  const a = acquireLock(file, { pid: 111, now, isAlive: () => true })
  assert.equal(a.ok, true)
  const b = acquireLock(file, { pid: 222, now, isAlive: () => true })
  assert.equal(b.ok, false)
  assert.equal(b.holder.pid, 111)
  const c = acquireLock(file, { pid: 333, now, isAlive: (pid) => pid !== 111 })
  assert.equal(c.ok, true)
  assert.equal(c.tookOver, 111)
  releaseLock(file, 222) // not ours: left alone
  assert.ok(fs.existsSync(file))
  releaseLock(file, 333)
  assert.ok(!fs.existsSync(file))
})

test('the load wait: starts at once on a quiet machine, waits while busy, gives up after the limit', async () => {
  const slept = []
  const sleep = async (ms) => { slept.push(ms) }
  const quiet = await waitForLoad({ max: 16, waitMinutes: 60, everyMinutes: 10, readLoad: () => 3, sleep })
  assert.deepEqual([quiet.ok, slept.length], [true, 0])
  const loads = [20, 18, 9]
  const busy = await waitForLoad({ max: 16, waitMinutes: 60, everyMinutes: 10, readLoad: () => loads.shift(), sleep })
  assert.equal(busy.ok, true)
  assert.equal(busy.waitedMinutes, 20)
  slept.length = 0
  const never = await waitForLoad({ max: 16, waitMinutes: 60, everyMinutes: 10, readLoad: () => 30, sleep })
  assert.equal(never.ok, false)
  assert.equal(slept.length, 6)
  assert.match(never.reason, /load average 30.*above 16.*60 minutes/)
})

test('readLoadAverage reads the five-minute figure', () => {
  const f = path.join(tmp(), 'loadavg')
  fs.writeFileSync(f, '12.50 17.25 9.00 3/900 1234\n')
  assert.equal(readLoadAverage(f), 17.25)
})

test('kept runs: at most keep runs and at most maxBytes, oldest first, never a protected run', () => {
  const dir = tmp()
  for (const n of ['2026-11-01-0300', '2026-11-08-0300', '2026-11-15-0300', '2026-11-22-0300', '2026-11-29-0300']) {
    fs.mkdirSync(path.join(dir, n))
    fs.writeFileSync(path.join(dir, n, 'f'), Buffer.alloc(1000))
  }
  const removed = pruneRuns({ runsDir: dir, keep: 3, maxBytes: 10 ** 9, protect: ['2026-11-01-0300'] })
  assert.deepEqual(removed, ['2026-11-08-0300', '2026-11-15-0300'])
  const bytes = pruneRuns({ runsDir: dir, keep: 10, maxBytes: 2500, protect: ['2026-11-29-0300'] })
  assert.deepEqual(bytes, ['2026-11-01-0300'])
  assert.deepEqual(fs.readdirSync(dir).sort(), ['2026-11-22-0300', '2026-11-29-0300'])
})
