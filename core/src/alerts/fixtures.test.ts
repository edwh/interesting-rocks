/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { POLICY } from './policy'
import { FIXTURES, loadTrace, runTrace, traceNames, validateTrace } from './fixtures.testkit'

// The names a design-required trace must have (alerts.md 4.9). A missing file is a failure, so a trace cannot be
// dropped quietly.
const REQUIRED = [
  'walk-past-well', 'boundary-wobble', 'one-fix-trusted', 'accuracy-gate', 'two-fix-gap', 'approx-radius', 'large-site-radius',
  'layer-tier-filter', 'wanted-overrides', 'visited-hidden-gone', 'cluster-two', 'cluster-sweep-in', 'cluster-many', 'rank-order',
  'cooldown-14d', 'not-now-24h', 'rate-min-gap', 'rate-hourly', 'quiet-hours-midnight', 'speed-gate-bus', 'speed-from-fixes',
  'gps-jump', 'stale-and-invalid', 'clock-backwards', 'plan-levels', 'data-reload-ids', 'texts-units-compass', 'settings-change',
  // the driving latch (trips.md 6.3), policy version 2, in its fourth version after the three rounds of review 5
  'driving-lights', 'driving-park-walk', 'driving-walk-wobble', 'driving-park-stand', 'driving-gap', 'driving-gap-fast', 'driving-pull-away',
  'driving-queue', 'driving-slow-town', 'driving-outlier', 'cycle-no-latch', 'cycle-descent', 'vehicles-allowed',
]

describe('trace fixtures: the files', () => {
  const { listed, onDisk } = traceNames()

  it('CU-ALERT-200 index.json lists exactly the files in traces/, in name order, so another language can find them [REQ-15]', () => {
    expect([...listed].sort()).toEqual(onDisk)
    expect(listed).toEqual([...listed].sort())
  })

  it('CU-ALERT-201 every trace the design requires is present, the twelve driving traces among them [REQ-15] [REQ-12] [REQ-21]', () => {
    for (const name of REQUIRED) expect(listed, name).toContain(name)
  })

  it('CU-ALERT-202 index.json carries the policy version, 2 since the driving latch [REQ-15] [REQ-12] [REQ-21]', () => {
    const index = JSON.parse(readFileSync(new URL('index.json', FIXTURES), 'utf8')) as { policyVersion: number }
    expect(index.policyVersion).toBe(POLICY.policyVersion)
    expect(index.policyVersion).toBe(2)
  })
})

describe('trace fixtures: every trace through the TypeScript engine', () => {
  const { listed } = traceNames()
  for (const name of listed) {
    it(`CU-ALERT-210 trace ${name} is well formed, names itself and gives the expected decisions [REQ-12]`, () => {
      const trace = loadTrace(name)
      expect(validateTrace(trace)).toEqual([])
      expect(trace.name).toBe(name)
      expect(trace.policyVersion).toBe(POLICY.policyVersion)
      const result = runTrace(trace)
      expect(result.failures).toEqual([])
    })
  }
})
