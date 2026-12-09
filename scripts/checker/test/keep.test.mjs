// Limits on what the checker keeps besides its runs (review F17): accept backups (only the newest few, so only those
// can be undone), and the notes log and the AI step's verdicts (a year). Units and the command line. No network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pruneAccepts, pruneNotes, pruneJudged } from '../lib/housekeep.mjs'
import { makeRepo, cli, toolDir, latest, rec } from './fixtures/repo.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'checker-keep-'))
const NOW = new Date('2026-12-09T03:00:00Z')

test('pruneAccepts keeps the newest by the time they were made, never a protected one', () => {
  const dir = tmp()
  const made = { 'run-a-1': '2026-12-01T00:00:00Z', 'run-b-1': '2026-12-03T00:00:00Z', 'run-c-1': '2026-12-02T00:00:00Z', 'run-d-1': '2026-12-04T00:00:00Z' }
  for (const [id, created] of Object.entries(made)) {
    fs.mkdirSync(path.join(dir, id, 'files'), { recursive: true })
    fs.writeFileSync(path.join(dir, id, 'manifest.json'), JSON.stringify({ id, created }))
  }
  assert.deepEqual(pruneAccepts({ dir, keep: 2, protect: [] }), ['run-a-1', 'run-c-1'])
  assert.deepEqual(fs.readdirSync(dir).sort(), ['run-b-1', 'run-d-1'])
  assert.deepEqual(pruneAccepts({ dir, keep: 0, protect: ['run-d-1'] }), ['run-b-1'])
})

test('notes and verdicts older than the limit go; newer ones and lines with no time stay', () => {
  const dir = tmp()
  const notes = path.join(dir, 'notes.log')
  fs.writeFileSync(notes, '2025-11-01T03:00:00.000Z old line\nno time here\n2026-06-01T03:00:00.000Z recent line\n')
  assert.equal(pruneNotes(notes, NOW, 365), 1)
  assert.equal(fs.readFileSync(notes, 'utf8'), 'no time here\n2026-06-01T03:00:00.000Z recent line\n')
  const judged = path.join(dir, 'judged.json')
  fs.writeFileSync(judged, JSON.stringify({ a: { verdict: 'yes', date: '2025-12-01' }, b: { verdict: 'no', date: '2026-12-01' } }))
  assert.equal(pruneJudged(judged, NOW, 365), 1)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(judged, 'utf8'))), ['b'])
})

test('an accept keeps only the newest backups (keepAccepts); a run trims the notes log', () => {
  const f = makeRepo({ keys: { stones: Array.from({ length: 20 }, (_, i) => rec(i + 1)) }, settings: { keepAccepts: 1, keepDays: 30 } })
  fs.mkdirSync(toolDir(f), { recursive: true })
  fs.writeFileSync(path.join(toolDir(f), 'notes.log'), '2026-01-01T03:00:00.000Z a note from long ago\n')
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify(Array.from({ length: 21 }, (_, i) => rec(i + 1))))
  assert.equal(cli(f, ['run', '--no-judge']).status, 0)
  assert.ok(!fs.readFileSync(path.join(toolDir(f), 'notes.log'), 'utf8').includes('long ago'))
  const a1 = cli(f, ['accept', latest(f)])
  assert.equal(a1.status, 0, a1.stderr)
  fs.writeFileSync(path.join(f.up, 'stones.json'), JSON.stringify(Array.from({ length: 22 }, (_, i) => rec(i + 1))))
  assert.equal(cli(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' }).status, 0)
  const a2 = cli(f, ['accept', latest(f)], { CHECKER_NOW: '2026-12-10T04:00:00.000Z' })
  assert.equal(a2.status, 0, a2.stderr)
  assert.match(a2.stdout, /Older accepts removed \(only the newest 1 can be undone\): 2026-12-09-0300-1/)
  assert.deepEqual(fs.readdirSync(path.join(toolDir(f), 'accepts')), ['2026-12-10-0300-1'])
})
