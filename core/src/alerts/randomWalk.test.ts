import { describe, expect, it } from 'vitest'
import { resolveSettings } from './defaults'
import { AlertEngine } from './engine'
import { POLICY } from './policy'
import type { Decision, Fix } from './types'
import { buildWorld, SetMarks, type WorldPlace } from './world.testkit'

// A property test with a seeded generator (alerts.md 12.1): over 20,000 random fixes in dense and sparse places,
//  - no place is told again within its 14 days (no Not now is used here);
//  - never more than 6 alerts in any hour, never within 60 s of the last;
//  - never in quiet hours;
//  - never for a hidden or gone place, nor a visited one while only unvisited places are wanted.
// The wall clock only moves forward here (the clock-backwards trace covers the other case).

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Scenario {
  name: string
  places: number
  spanLat: number
  spanLon: number
  seed: number
}

function run(sc: Scenario) {
  const rand = rng(sc.seed)
  const lat0 = 51.5
  const lon0 = -1.0
  const places: WorldPlace[] = Array.from({ length: sc.places }, (_, i) => ({
    n: i + 1,
    id: `p${i + 1}`,
    layer: Math.floor(rand() * 4), // layer 3 (plaques) is not an alert layer
    tier: rand() < 0.7 ? 1 : 2,
    access: rand() < 0.05 ? 3 : Math.floor(rand() * 3),
    approx: rand() < 0.2,
    lat: Math.round((lat0 + (rand() - 0.5) * sc.spanLat) * 1e5) / 1e5,
    lon: Math.round((lon0 + (rand() - 0.5) * sc.spanLon) * 1e5) / 1e5,
  }))
  const byId = new Map(places.map((p) => [p.id, p]))
  const pick = (share: number) => places.filter(() => rand() < share).map((p) => p.n)
  const marks = new SetMarks({ visited: pick(0.1), hidden: pick(0.05), wanted: pick(0.05) })
  const world = buildWorld(places)
  const settings = resolveSettings({ highlightsOnly: rand() < 0.5, onlyUnvisited: true })
  const engine = new AlertEngine({ index: world.index, directory: world.directory, marks, settings })

  let lat = lat0
  let heading = 0
  let lon = lon0
  let elapsed = 0
  let skew = 0
  const wall0 = Date.UTC(2026, 5, 14, 6, 0, 0)
  const alerts: Array<{ wall: number; ids: string[]; offset: number }> = []
  const lastFired = new Map<string, number>()
  let violations: string[] = []
  const decisions: Decision[] = []
  // the driving latch (trips.md 6.2), read from inside the engine: how often it began, and how often it ended by a walk
  // or by the five minutes, so the walk is known to reach every part of it (review 5, L7)
  const inside = engine as unknown as { driving: boolean; lastFastMs: number | null }
  const latch = { began: 0, walked: 0, held: 0 }

  for (let i = 0; i < 20000; i++) {
    // move: mostly small steps, sometimes a jump, sometimes back to where places are
    const r = rand()
    const stepM = r < 0.85 ? rand() * 25 : r < 0.97 ? 50 + rand() * 300 : 1000 + rand() * 4000
    if (rand() < 0.4) heading = rand() * Math.PI * 2 // often on in the same direction, so a walk can end the latch (L7)
    const ang = heading
    lat += (stepM * Math.cos(ang)) / 111194.9266
    lon += (stepM * Math.sin(ang)) / (111194.9266 * Math.cos((lat * Math.PI) / 180))
    if (Math.abs(lat - lat0) > sc.spanLat) lat = lat0 + (rand() - 0.5) * sc.spanLat
    if (Math.abs(lon - lon0) > sc.spanLon) lon = lon0 + (rand() - 0.5) * sc.spanLon
    elapsed += rand() < 0.03 ? 0 : 1000 + Math.floor(rand() * 119000) // sometimes a stale fix
    if (rand() < 0.02) elapsed += 120000 + Math.floor(rand() * 600000) // sometimes a gap of 2 to 12 minutes (review 5, L7)
    if (rand() < 0.002) skew += 20 * 3600 * 1000 + Math.floor(rand() * 5 * 24 * 3600 * 1000) // the walk goes on tomorrow, or in a few days
    const acc = rand()
    const f: Fix = {
      wallMs: wall0 + elapsed + skew,
      elapsedMs: elapsed,
      lat,
      lon,
      accuracyM: acc < 0.05 ? null : acc < 0.15 ? 70 : acc < 0.5 ? 20 : 40,
      speedMps: rand() < 0.3 ? null : rand() < 0.1 ? 7 + rand() * 10 : rand() * 3,
      utcOffsetMin: 60,
    }
    const was = inside.driving
    const lastFast = inside.lastFastMs
    const d = engine.onFix(f)
    decisions.push(d)
    if (!was && inside.driving) latch.began++
    if (was && !inside.driving) {
      if (lastFast !== null && f.elapsedMs - lastFast >= POLICY.drivingHoldMs) latch.held++
      else latch.walked++
    }
    if (d.status !== 'alert') continue
    const ids = d.ops.filter((o) => o.op === 'fire').map((o) => (o as { placeId: string }).placeId)
    alerts.push({ wall: f.wallMs, ids, offset: f.utcOffsetMin })
    const local = (((Math.floor(f.wallMs / 60000) + f.utcOffsetMin) % 1440) + 1440) % 1440
    if (local >= 1320 || local < 420) violations.push(`alert in quiet hours at local minute ${local}`)
    for (const id of ids) {
      const p = byId.get(id) as WorldPlace
      if (p.access === 3) violations.push(`${id} is gone`)
      if (marks.has('hidden', p.n)) violations.push(`${id} is hidden`)
      if (marks.has('visited', p.n)) violations.push(`${id} is visited`)
      const before = lastFired.get(id)
      if (before !== undefined && f.wallMs - before < POLICY.coolDownMs) violations.push(`${id} told again after ${f.wallMs - before} ms`)
      lastFired.set(id, f.wallMs)
    }
  }
  for (let i = 1; i < alerts.length; i++) {
    const a = alerts[i] as { wall: number }
    const prev = alerts[i - 1] as { wall: number }
    if (a.wall - prev.wall < POLICY.minGapMs) violations.push(`alerts ${a.wall - prev.wall} ms apart`)
    if (i >= POLICY.maxAlertsPerHour) {
      const first = alerts[i - POLICY.maxAlertsPerHour] as { wall: number }
      if (a.wall - first.wall < POLICY.hourMs) violations.push(`${POLICY.maxAlertsPerHour + 1} alerts in ${a.wall - first.wall} ms`)
    }
  }
  violations = violations.slice(0, 5)
  return { violations, alerts, decisions, latch }
}

describe('random walks', () => {
  const scenarios: Scenario[] = [
    { name: 'dense', places: 400, spanLat: 0.014, spanLon: 0.022, seed: 20260614 },
    { name: 'sparse', places: 150, spanLat: 0.06, spanLon: 0.09, seed: 7 },
    { name: 'dense, other seed', places: 400, spanLat: 0.014, spanLon: 0.022, seed: 99 },
  ]
  for (const sc of scenarios) {
    it(`CU-ALERT-250 20,000 random fixes in a ${sc.name} place set break none of the rules, and the walk does alert [REQ-12]`, () => {
      const { violations, alerts, decisions, latch } = run(sc)
      expect(violations).toEqual([])
      expect(alerts.length).toBeGreaterThan(5) // the test is not empty
      // the latch began, and ended both ways, in every walk, so the digest of walkDigest.ts holds the engines together on it
      // (fixes come about a minute apart, so the five minutes usually come first: 2 to 4 walks end it in each walk)
      expect(latch.began, JSON.stringify(latch)).toBeGreaterThan(10)
      expect(latch.walked, JSON.stringify(latch)).toBeGreaterThan(0)
      expect(latch.held, JSON.stringify(latch)).toBeGreaterThan(10)
      // in a dense set the limits are met often enough to be tested: the rate and the quiet hours both held something back
      if (sc.places >= 400) {
        expect(decisions.some((d) => d.reason === 'quiet')).toBe(true)
        expect(decisions.some((d) => d.reason === 'rate_gap')).toBe(true)
      }
    })
  }
})
