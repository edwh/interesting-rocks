// Running the app's data build on the dry-run result: every threshold rule that trips is found (the build stops at
// the first, so the step accepts each in turn and runs again), each becomes an alarm, and a failure that cannot be
// accepted is an alarm too. The big output files are removed; only the build's report is kept.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runAppBuild, appBuildAlarms } from '../lib/appbuild.mjs'

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-app-build.mjs')
const go = (env) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appbuild-'))
  const r = runAppBuild({ script: FAKE, tree: dir, out: path.join(dir, 'app'), baseline: path.join(dir, 'baseline.json'), maxRounds: 10, env })
  return { r, dir }
}

test('a clean build is no alarm', () => {
  const { r, dir } = go({})
  assert.deepEqual([r.ok, r.rules], [true, []])
  assert.deepEqual(appBuildAlarms(r), [])
  assert.ok(!fs.existsSync(path.join(dir, 'app', 'places-big.db')), 'the database is not kept')
  assert.ok(fs.existsSync(path.join(dir, 'app', 'build-report.json')))
})

test('each threshold rule that trips is found and is an alarm', () => {
  const { r } = go({ FAKE_REFUSE: 'shrink:rocks,unstable-ids' })
  assert.equal(r.ok, false)
  assert.deepEqual(r.rules, ['shrink:rocks', 'unstable-ids'])
  assert.deepEqual(appBuildAlarms(r).map((a) => a.code), ['app:shrink:rocks', 'app:unstable-ids'])
  assert.deepEqual(appBuildAlarms(r)[0].layers, ['rocks'])
})

test('a failure that cannot be accepted is an alarm with its message', () => {
  const { r } = go({ FAKE_BROKEN: '1' })
  assert.equal(r.ok, false)
  assert.match(r.failure, /F-07/)
  assert.deepEqual(appBuildAlarms(r).map((a) => a.code), ['app:F-07'])
})
