// node --test core/fixtures/alerts/gen/
// The driving traces in ../traces/ are exactly what driving.mjs writes, and are listed in ../index.json.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, files } from './driving.mjs'

const NAMES = ['driving-lights', 'driving-park-walk', 'driving-gap', 'driving-queue', 'cycle-no-latch', 'cycle-descent', 'vehicles-allowed']

test('GEN-DRIVE-01 the generator writes the seven traces of trips.md 6.3, at policy version 2 [REQ-12] [REQ-21]', () => {
  const traces = build()
  assert.deepEqual(traces.map((t) => t.name).sort(), [...NAMES].sort())
  for (const t of traces) assert.equal(t.policyVersion, 2, t.name)
})

test('GEN-DRIVE-02 the committed trace files are what the generator writes [REQ-12] [REQ-21]', () => {
  for (const f of files()) assert.equal(readFileSync(f.file, 'utf8'), f.text, `${f.name}: run node core/fixtures/alerts/gen/driving.mjs`)
})

test('GEN-DRIVE-03 index.json lists every driving trace [REQ-12] [REQ-21]', () => {
  const index = JSON.parse(readFileSync(new URL('../index.json', import.meta.url), 'utf8'))
  for (const name of NAMES) assert.ok(index.traces.includes(name), name)
})

test('GEN-DRIVE-04 the latch traces each hold back a place the speed gate alone would let through [REQ-12] [REQ-21]', () => {
  // the notes the generator writes say so where the smoothed speed is under 6 m/s and an untold place is inside
  const why = 'is under the 6 m/s gate and a place is inside its radius, but the latch holds'
  for (const t of build()) {
    const held = t.steps.some((s) => typeof s.note === 'string' && s.note.includes(why))
    const latch = ['driving-lights', 'driving-park-walk', 'driving-gap', 'driving-queue', 'cycle-descent'].includes(t.name)
    assert.equal(held, latch, t.name)
  }
})
