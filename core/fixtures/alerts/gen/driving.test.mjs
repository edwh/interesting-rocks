// node --test core/fixtures/alerts/gen/
// The driving traces in ../traces/ are exactly what driving.mjs writes, are listed in ../index.json, and each proves
// what its row of trips.md 6.3 says (the generator refuses to write one that does not; these say it once more).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, files, proofs } from './driving.mjs'

const NAMES = [
  'driving-lights', 'driving-park-walk', 'driving-park-stand', 'driving-gap', 'driving-gap-fast', 'driving-queue', 'driving-outlier',
  'cycle-no-latch', 'cycle-descent', 'vehicles-allowed',
]

test('GEN-DRIVE-01 the generator writes the ten traces of trips.md 6.3, at policy version 2 [REQ-12] [REQ-21]', () => {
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

test('GEN-DRIVE-04 the latch changes what the speed gate alone decides exactly where trips.md 6.3 says it holds a place back [REQ-12] [REQ-21]', () => {
  const holds = ['driving-lights', 'driving-park-walk', 'driving-park-stand', 'driving-gap', 'driving-gap-fast', 'driving-queue', 'cycle-descent']
  for (const p of proofs()) assert.equal(p.sameAsGate, !holds.includes(p.name), p.name)
  // and the notes say where: the speed gate would let a place through, but the latch holds
  for (const t of build()) {
    const held = t.steps.some((s) => typeof s.note === 'string' && s.note.includes('but the latch holds'))
    assert.equal(held, holds.includes(t.name), t.name)
  }
})

test('GEN-DRIVE-05 a walker with one position far off, and a cyclist with three seconds over 11 m/s, are never latched; with fast travel allowed the latch runs [REQ-12] [REQ-21]', () => {
  const by = Object.fromEntries(proofs().map((p) => [p.name, p]))
  assert.equal(by['driving-outlier'].everDriving, false)
  assert.equal(by['cycle-no-latch'].everDriving, false)
  assert.equal(by['vehicles-allowed'].everDriving, true)
})

test('GEN-DRIVE-06 two traces have fixes with no stated speed, so the speeds worked out from positions are held together in both languages (review 5, L7) [REQ-12] [REQ-21]', () => {
  const unstated = proofs().filter((p) => p.unstated).map((p) => p.name).sort()
  assert.deepEqual(unstated, ['driving-gap-fast', 'driving-outlier'])
  const outlier = build().find((t) => t.name === 'driving-outlier')
  assert.ok(outlier.steps.every((s) => s.fix.speed === null))
})
