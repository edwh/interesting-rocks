// The checker's committed configuration against scripts/layers.config.json: every fetch command is run by a job,
// left out with a reason, or belongs to a layer that is not checked; every source file is written by one job. And
// the freshness rules: the minimum interval, the half-day slack, a failed check retried within a week, --force.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig, plan, isDue } from '../lib/config.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const layers = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/layers.config.json'), 'utf8'))
const config = loadConfig(path.join(REPO, 'scripts/checker/checker.config.json'))

test('every fetch command of every layer is covered, and every source file has exactly one job', () => {
  const p = plan(config, layers)
  assert.deepEqual(p.uncovered, [])
  for (const L of layers) {
    if (config.notChecked[L.key]) continue
    for (const s of L.sources || [L.key]) {
      if (L.key === 'goldsworthy') continue
      assert.equal(p.jobs.filter((j) => j.writes.includes(s)).length, 1, `source ${s}`)
    }
  }
  assert.deepEqual(p.layerSources.listed, ['listed-england', 'listed-scotland', 'listed-wales'])
  assert.ok(p.sourceJob.get('artwork-osm').osm)
})

test('every source is checked at least weekly (the owner, 29 December 2026), the large national registers too', () => {
  const p = plan(config, layers)
  const days = (s) => p.sourceJob.get(s).intervalDays
  for (const s of ['listed-england', 'listed-scotland', 'plaques', 'benchmarks', 'mills', 'hillforts', 'wells']) assert.equal(days(s), 7, s)
  assert.deepEqual(p.jobs.filter((j) => !(j.intervalDays <= 7)).map((j) => j.name), [])
})

test('a job is due when never checked, after its interval (less half a day), and a failed one within a week', () => {
  const now = new Date('2026-12-30T03:00:00Z')
  const job = { name: 'listed-england', intervalDays: 28, writes: ['listed-england'] }
  assert.equal(isDue(job, undefined, now).due, true)
  assert.equal(isDue(job, { lastAttempt: '2026-12-20T03:00:00Z', lastOk: true }, now).due, false)
  assert.equal(isDue(job, { lastAttempt: '2026-12-02T15:00:00Z', lastOk: true }, now).due, true)
  assert.equal(isDue(job, { lastAttempt: '2026-12-23T03:00:00Z', lastOk: false }, now).due, true)
  assert.equal(isDue(job, { lastAttempt: '2026-12-24T03:00:00Z', lastOk: false }, now).due, false)
})

test('--force names a job or one of its sources, or all', () => {
  const now = new Date('2026-12-30T03:00:00Z')
  const job = { name: 'warmemorials', intervalDays: 7, writes: ['warmemorials-wd', 'warmemorials-osm'] }
  const st = { lastAttempt: '2026-12-29T03:00:00Z', lastOk: true }
  assert.equal(isDue(job, st, now).due, false)
  assert.equal(isDue(job, st, now, ['warmemorials-osm']).due, true)
  assert.equal(isDue(job, st, now, ['warmemorials']).due, true)
  assert.equal(isDue(job, st, now, ['all']).due, true)
  assert.equal(isDue(job, st, now, ['rocks']).due, false)
})
