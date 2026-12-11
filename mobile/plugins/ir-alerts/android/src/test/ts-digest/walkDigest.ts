// Prints a SHA-256 for each random walk of the Kotlin RandomWalkPropertyTest, made by the TYPESCRIPT engine.
//
// The Kotlin test runs the same seeded walks (core/src/alerts/randomWalk.test.ts, ported) through the Kotlin engine
// and compares its own digest with the ones printed here, so the two engines are held to the same decision on every
// one of 60,000 fixes, not only on the hand-written traces. If the TypeScript engine's behaviour changes on purpose,
// run this again and put the new digests in RandomWalkPropertyTest.EXPECTED_DIGESTS after checking that the Kotlin
// engine was changed to match.
//
// Run from the repository root (esbuild is already in core/node_modules; nothing is installed):
//   core/node_modules/.bin/esbuild mobile/plugins/ir-alerts/android/src/test/ts-digest/walkDigest.ts \
//     --bundle --platform=node --format=cjs --outfile=/tmp/walkDigest.cjs && node /tmp/walkDigest.cjs
import { createHash } from 'node:crypto'
import { resolveSettings } from '../../../../../../../core/src/alerts/defaults'
import { AlertEngine } from '../../../../../../../core/src/alerts/engine'
import type { Decision, Fix, StateOp } from '../../../../../../../core/src/alerts/types'
import { buildWorld, SetMarks, type WorldPlace } from '../../../../../../../core/src/alerts/world.testkit'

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

function opText(o: StateOp): string {
  switch (o.op) {
    case 'fire':
      return `fire,${o.placeId},${o.firedMs},${o.rearmMs},${o.lat5},${o.lon5},${o.radiusM}`
    case 'left':
    case 'forget':
      return `${o.op},${o.placeId}`
    case 'rearm':
      return `rearm,${o.placeId},${o.rearmMs}`
    case 'log':
      return `log,${o.atMs}`
    case 'pruneLog':
      return `pruneLog,${o.beforeMs}`
  }
}

function line(d: Decision): string {
  return [
    d.status,
    d.reason ?? '',
    d.alert?.kind ?? '',
    d.alert?.title ?? '',
    d.alert?.text ?? '',
    (d.alert?.places ?? []).map((p) => `${p.placeId}/${p.distanceM}/${p.bearingDeg}`).join(';'),
    d.ops.map(opText).join(';'),
    `${d.request.level},${d.request.intervalMs},${d.request.minDistM},${d.request.maxDelayMs}`,
    d.nearestM === null ? 'null' : String(Math.floor(d.nearestM * 1000 + 0.5)),
  ].join('|')
}

function run(sc: Scenario): { digest: string; alerts: number } {
  const rand = rng(sc.seed)
  const lat0 = 51.5
  const lon0 = -1.0
  const places: WorldPlace[] = Array.from({ length: sc.places }, (_, i) => ({
    n: i + 1,
    id: `p${i + 1}`,
    layer: Math.floor(rand() * 4),
    tier: rand() < 0.7 ? 1 : 2,
    access: rand() < 0.05 ? 3 : Math.floor(rand() * 3),
    approx: rand() < 0.2,
    lat: Math.round((lat0 + (rand() - 0.5) * sc.spanLat) * 1e5) / 1e5,
    lon: Math.round((lon0 + (rand() - 0.5) * sc.spanLon) * 1e5) / 1e5,
  }))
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
  const hash = createHash('sha256')
  let alerts = 0
  for (let i = 0; i < 20000; i++) {
    const r = rand()
    const stepM = r < 0.85 ? rand() * 25 : r < 0.97 ? 50 + rand() * 300 : 1000 + rand() * 4000
    if (rand() < 0.4) heading = rand() * Math.PI * 2
    const ang = heading
    lat += (stepM * Math.cos(ang)) / 111194.9266
    lon += (stepM * Math.sin(ang)) / (111194.9266 * Math.cos((lat * Math.PI) / 180))
    if (Math.abs(lat - lat0) > sc.spanLat) lat = lat0 + (rand() - 0.5) * sc.spanLat
    if (Math.abs(lon - lon0) > sc.spanLon) lon = lon0 + (rand() - 0.5) * sc.spanLon
    elapsed += rand() < 0.03 ? 0 : 1000 + Math.floor(rand() * 119000)
    if (rand() < 0.02) elapsed += 120000 + Math.floor(rand() * 600000)
    if (rand() < 0.002) skew += 20 * 3600 * 1000 + Math.floor(rand() * 5 * 24 * 3600 * 1000)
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
    const d = engine.onFix(f)
    if (d.status === 'alert') alerts++
    hash.update(line(d) + '\n')
  }
  return { digest: hash.digest('hex'), alerts }
}

const scenarios: Scenario[] = [
  { name: 'dense', places: 400, spanLat: 0.014, spanLon: 0.022, seed: 20260614 },
  { name: 'sparse', places: 150, spanLat: 0.06, spanLon: 0.09, seed: 7 },
  { name: 'dense, other seed', places: 400, spanLat: 0.014, spanLon: 0.022, seed: 99 },
]
for (const sc of scenarios) {
  const { digest, alerts } = run(sc)
  console.log(`${sc.name}: alerts ${alerts} digest ${digest}`)
}
