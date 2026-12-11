// node --test core/fixtures/alerts/gen/driving.test.mjs
// The driving traces in ../traces/ are exactly what driving.mjs writes, are listed in ../index.json, and each proves
// what its row of trips.md 6.3 says (the generator refuses to write one that does not; these say it once more).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, files, proofs } from './driving.mjs'

const NAMES = [
  'driving-lights', 'driving-park-walk', 'driving-walk-wobble', 'driving-park-stand', 'driving-gap', 'driving-gap-fast', 'driving-pull-away',
  'driving-queue', 'driving-slow-town', 'driving-outlier', 'cycle-no-latch', 'cycle-descent', 'vehicles-allowed',
]

test('GEN-DRIVE-01 the generator writes the thirteen traces of trips.md 6.3, at policy version 2 [REQ-12] [REQ-21]', () => {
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
  const holds = ['driving-lights', 'driving-park-walk', 'driving-walk-wobble', 'driving-park-stand', 'driving-gap', 'driving-gap-fast', 'driving-pull-away', 'driving-queue', 'driving-slow-town', 'cycle-descent']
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

test('GEN-DRIVE-06 four traces have fixes with no stated speed, so the speeds worked out from positions are held together in both languages (review 5, L7 and N4) [REQ-12] [REQ-21]', () => {
  const unstated = proofs().filter((p) => p.unstated).map((p) => p.name).sort()
  assert.deepEqual(unstated, ['driving-gap-fast', 'driving-outlier', 'driving-pull-away', 'driving-walk-wobble'])
  const outlier = build().find((t) => t.name === 'driving-outlier')
  assert.ok(outlier.steps.every((s) => s.fix.speed === null))
})

test('GEN-DRIVE-08 review 5 N4: a stop of over two minutes, then a first fix with no stated speed 80 m or more from where a walk could begin, inside a radius, is quiet; a walk with no stated speed at all, a fix a second, is told at about 80 m [REQ-12] [REQ-21]', () => {
  const pull = build().find((t) => t.name === 'driving-pull-away')
  const i = pull.steps.findIndex((s, k) => k > 0 && s.fix.speed === null && s.t - pull.steps[k - 1].t > 120000)
  assert.ok(i > 0, 'a fix with no stated speed after a gap of over 2 minutes')
  assert.equal(pull.steps[i].expect.reason, 'speed')
  assert.match(pull.steps[i].note, /driving does not end here/)
  const wobble = build().find((t) => t.name === 'driving-walk-wobble')
  const told = wobble.steps.find((s) => s.expect.alert?.placeIds[0] === 'wells-wobble-c')
  assert.ok(told && told.fix.speed === null, 'Wobble Well C is told at a fix that states no speed')
  assert.match(told.note, /m from where a walk could begin .*driving ends/)
})

test('GEN-DRIVE-09 review 5 N2: the second descent of cycle-descent is followed by a ride over the gate for 19 minutes and a climb, where the well is told; with no limit to the hold starting again it would not be [REQ-12] [REQ-21]', () => {
  const t = build().find((x) => x.name === 'cycle-descent')
  const told = t.steps.find((s) => s.expect.alert?.placeIds[0] === 'wells-climb')
  assert.ok(told, 'Climb Well is told')
  assert.ok(t.steps.some((s) => typeof s.note === 'string' && s.note.includes('the five minutes are no longer started again')), 'the notes say where the limit is met')
})

test('GEN-DRIVE-07 one trace walks as a phone reports a walk: positions a few metres out from fix to fix and a stated speed that wanders, a fix every 5 s and every second (review 5, M6) [REQ-12] [REQ-21]', () => {
  const t = build().find((x) => x.name === 'driving-walk-wobble')
  const walk = t.steps.filter((s) => s.fix.speed !== null && s.fix.speed > 0 && s.fix.speed < 3)
  const speeds = new Set(walk.map((s) => s.fix.speed))
  assert.ok(Math.min(...speeds) <= 0.8 && Math.max(...speeds) >= 2.6, 'the stated speed wanders from 0.8 to 2.6 m/s')
  const gaps = new Set(walk.slice(1).map((s, k) => s.t - walk[k].t))
  assert.ok(gaps.has(5000) && gaps.has(1000), 'a fix every 5 s, and every second')
  // between fixes a second apart the positions jump by up to several metres, both ways
  const R = 6371008.8
  const moves = walk.slice(1).map((s, k) => ((s.fix.lat - walk[k].fix.lat) * Math.PI * R) / 180)
  assert.ok(moves.some((m) => m > 4) && moves.some((m) => m < 0), 'positions a few metres out, forwards and back')
})
