// A check that fails says so: the exit code (which systemd shows as a failed unit), a line at error or warning
// priority for the journal under the timer, and the status command, which also warns when no check has finished
// for two weeks. Command line against a small fixture repository. No network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeRepo, cli, rec } from './fixtures/repo.mjs'

const keys = () => ({ stones: Array.from({ length: 30 }, (_, i) => rec(i + 1)), wells: [rec(41, { name: 'Well 41' })] })

test('a run in which no due source could be checked exits 1, with an error line for the journal; status says FAILED', () => {
  const f = makeRepo({ keys: keys(), commands: { stones: 'exit 3', wells: 'exit 3' } })
  const r = cli(f, ['run', '--no-judge', '--timer'])
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /^<3>check \S+ failed: no source was checked/m)
  const s = cli(f, ['status'])
  assert.match(s.stdout, /FAILED \(no source was checked/)
})

test('alarms leave the exit code at 0 but give a warning line; status warns when no check has finished for two weeks', () => {
  const f = makeRepo({ keys: keys() })
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify(keys().stones.slice(0, 15))) // half gone: a failed check
  const r = cli(f, ['run', '--no-judge', '--timer'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stderr, /^<4>check \S+: 1 alarms to examine before accepting \(failed:stones\)/m)
  const plain = cli(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' })
  assert.doesNotMatch(plain.stderr, /^<\d>/m, 'no priority prefix outside the timer')
  assert.doesNotMatch(cli(f, ['status'], { CHECKER_NOW: '2026-12-11T03:00:00.000Z' }).stdout, /WARNING/)
  assert.match(cli(f, ['status'], { CHECKER_NOW: '2026-12-30T03:00:00.000Z' }).stdout, /WARNING: no check has finished since 2026-12-10/)
})
