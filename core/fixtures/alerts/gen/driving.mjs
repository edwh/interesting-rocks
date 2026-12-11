#!/usr/bin/env node
// Writes the seven driving traces of trips.md 6.3 (alerts.md 4.9) into ../traces/.
//
//   node core/fixtures/alerts/gen/driving.mjs           write the files
//   node core/fixtures/alerts/gen/driving.mjs --check   say whether the committed files are what this writes (exit 1 if not)
//
// Every speed is stated: a fix carries the speed the phone reports, so the engine's step 5 takes it as it is and no
// speed is worked out from positions. The expected decisions are worked out here from the rules (alerts.md 4.4 steps
// 5, 5b, 10, 11, 13 to 15 and 4.6), not by running an engine: the smoothed speed, the driving latch, which places are
// inside their radius and which were told already. The engines' tests then run the files in both languages.
//
// The scenarios are kept simple so that the model here stays small: one layer of holy wells (radius 100 m), every fix
// of accuracy 10 m (trusted, so one fix inside a radius is enough), places on one north-south line, never two untold
// places inside at once, well apart in time so the hourly cap is never met, 10:00 UTC so quiet hours never apply.
// The model refuses to write a trace that comes too near a threshold: a smoothed speed within 0.05 m/s of 2.5, 6 or
// 11, a fix within 0.5 m of a radius or of twice the radius of a told place.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const HERE = new URL('./', import.meta.url)
const TRACES = new URL('../traces/', HERE)

// ---- the rules as the design gives them (alerts.md 4.2, 4.4, 4.6, 4.8; trips.md 6.2) ----
const R = 6371008.8
const RAD = Math.PI / 180
const RADIUS_M = 100 // a holy well at the "normal" nearness (4.6)
const LEAVE_FACTOR = 2
const SPEED_GATE = 6.0
const SPEED_RESET_GAP_MS = 120000
const LATCH = 11.0
const EXIT = 2.5
const EXIT_HOLD_MS = 120000
const MIN_GAP_MS = 60000
const TRUSTED_ACC = 25

const LAT0 = 51.2
const LON = -1.8
const ACC = 10
const POLICY_VERSION = 2

const round5 = (x) => Math.round(x * 1e5) / 1e5
/** The latitude `northM` metres north of the line's origin, to five decimals (1e-5 degree is 1.112 m). */
const latAt = (northM) => round5(LAT0 + northM / (R * RAD))
/** Distance of section 4.2 along a meridian. */
const dist = (lat1, lat2) => R * Math.abs((lat2 - lat1) * RAD)

function place(n, id, name, northM) {
  return { n, id, name, kind: 'Holy well', layer: 0, tier: 1, access: 0, approx: false, lat: latAt(northM), lon: LON }
}

/** A route: fixes every `every` seconds, each with the speed it states, moving north at that speed. */
class Route {
  constructor(northM) {
    this.t = 0
    this.north = northM
    this.items = [] // { t, north, speed } or { t, note } for other steps
    this.first = true
  }
  fix(speed) {
    this.items.push({ t: this.t, north: this.north, speed })
  }
  /** The first fix, then `seconds` more at `speed`, one every `every` s. */
  go(speed, seconds, every = 5) {
    if (this.first) {
      this.fix(speed)
      this.first = false
    }
    for (let s = every; s <= seconds; s += every) {
      this.t += every * 1000
      this.north += speed * every
      this.fix(speed)
    }
    return this
  }
  /** One fix per entry of `speeds`, `every` s apart, each moving on at its own speed. */
  pattern(speeds, every = 5) {
    for (const v of speeds) {
      this.t += every * 1000
      this.north += v * every
      this.fix(v)
    }
    return this
  }
  stop(seconds, every = 5) {
    return this.go(0, seconds, every)
  }
  /** No fix for `seconds`; the next fix is `northM` (where the person has got to). */
  gap(seconds, northM, speed) {
    this.t += seconds * 1000
    this.north = northM
    this.fix(speed)
    return this
  }
}

/**
 * The expected decision of every fix, from the rules. `includeVehicles` as the trace's settings say. Returns the steps
 * with `expect` and a note where something changes, and throws when a fix is too near a threshold.
 */
function decide(name, route, places, includeVehicles) {
  const problems = []
  let last = null // { t }
  let smooth = null
  let driving = false
  let slowSince = null
  const told = new Map() // id -> { left }
  let lastAlert = null
  const steps = []
  for (const it of route.items) {
    const lat = latAt(it.north)
    const notes = []
    // step 5: the speed (the phone states it)
    const dt = last === null ? null : it.t - last.t
    const v = it.speed
    if (dt !== null && dt > SPEED_RESET_GAP_MS) smooth = v
    else smooth = smooth === null ? v : 0.5 * v + 0.5 * smooth
    for (const edge of [EXIT, SPEED_GATE, LATCH]) {
      if (Math.abs(smooth - edge) < 0.05) problems.push(`${name} t=${it.t}: smoothed speed ${smooth} is within 0.05 of ${edge}`)
    }
    // step 5b: the driving latch
    if (dt !== null && dt > EXIT_HOLD_MS && v <= EXIT && driving) {
      driving = false
      slowSince = null
      notes.push(`no fix for ${dt / 1000} s and now ${v} m/s: the hold has passed, the latch is off`)
    }
    if (smooth > LATCH) {
      if (!driving) notes.push(`smoothed ${fmt(smooth)} m/s is over 11: the latch is on`)
      driving = true
      slowSince = null
    } else if (driving) {
      if (smooth <= EXIT) {
        if (slowSince === null) {
          slowSince = it.t
          notes.push(`smoothed ${fmt(smooth)} m/s, at walking pace or under: the 120 s hold starts`)
        }
        if (it.t - slowSince >= EXIT_HOLD_MS) {
          driving = false
          slowSince = null
          notes.push(`${EXIT_HOLD_MS / 1000} s at walking pace: the latch is off`)
        }
      } else if (slowSince !== null) {
        slowSince = null
        notes.push(`smoothed ${fmt(smooth)} m/s is over 2.5: the hold starts again`)
      }
    }
    last = { t: it.t }
    // step 8: leaving (only for the margin check: told places stay told for 14 days whatever happens)
    for (const p of places) {
      const e = told.get(p.id)
      if (!e || e.left) continue
      const d = dist(lat, p.lat)
      if (Math.abs(d - LEAVE_FACTOR * RADIUS_M) < 0.5) problems.push(`${name} t=${it.t}: ${d} m from ${p.id} is within 0.5 m of twice its radius`)
      if (d > LEAVE_FACTOR * RADIUS_M) e.left = true
    }
    // step 10: the speed gate and the latch
    let expect
    const fast = smooth > SPEED_GATE
    if (!includeVehicles && (fast || driving)) {
      expect = { alert: null, reason: 'speed' }
      if (!fast && placesInside(lat, places, problems, name, it.t).some((p) => !told.has(p.id))) {
        notes.push(`smoothed ${fmt(smooth)} m/s is under the 6 m/s gate and a place is inside its radius, but the latch holds`)
      }
    } else {
      // steps 11 to 15: inside a radius, not told (a told place stays told: 14 days), trusted, the minimum gap
      const kept = placesInside(lat, places, problems, name, it.t).filter((p) => !told.has(p.id))
      if (kept.length === 0) expect = { alert: null, reason: 'idle' }
      else if (ACC > TRUSTED_ACC) throw new Error('every fix here is trusted')
      else if (lastAlert !== null && it.t - lastAlert < MIN_GAP_MS) expect = { alert: null, reason: 'rate_gap' }
      else {
        if (kept.length > 1) throw new Error(`${name} t=${it.t}: two places at once is not modelled here`)
        expect = { alert: { kind: 'single', placeIds: [kept[0].id] }, reason: null }
        told.set(kept[0].id, { left: false })
        lastAlert = it.t
        notes.push(`${fmt(dist(lat, kept[0].lat))} m from ${kept[0].name}: told`)
      }
    }
    const step = { t: it.t }
    if (notes.length > 0) step.note = notes.join('; ')
    step.fix = { lat, lon: LON, acc: ACC, speed: v }
    step.expect = expect
    steps.push(step)
  }
  if (problems.length > 0) throw new Error(problems.join('\n'))
  return steps
}

function placesInside(lat, places, problems, name, t) {
  const out = []
  for (const p of places) {
    const d = dist(lat, p.lat)
    if (Math.abs(d - RADIUS_M) < 0.5) problems.push(`${name} t=${t}: ${d} m from ${p.id} is within 0.5 m of its radius`)
    if (d <= RADIUS_M) out.push(p)
  }
  return out
}

const fmt = (x) => (Math.round(x * 1000) / 1000).toString()

function trace(name, about, places, route, includeVehicles = false) {
  const steps = decide(name, route, places, includeVehicles)
  return {
    format: 1,
    name,
    about,
    policyVersion: POLICY_VERSION,
    startWall: '2026-06-14T10:00:00Z',
    utcOffsetMin: 0,
    settings: { units: 'mi', layerKeys: ['wells'], includeVehicles },
    layers: [{ idx: 0, key: 'wells', name: 'Holy wells', curated: false }],
    places,
    marks: { visited: [], wanted: [], hidden: [] },
    state: { fired: [], alertLog: [] },
    steps,
  }
}

// ---- the seven scenarios (trips.md 6.3) ----
export function build() {
  const out = []

  // A car at 13 m/s stops at traffic lights 42 m short of a roadside well for 60 s, then drives on past it.
  out.push(
    trace(
      'driving-lights',
      'A car at 13 m/s stops at traffic lights 42 m short of a well for 60 s, then drives on past it at 13 m/s. Before the latch the well was told at the lights, once the smoothed speed fell under 6 m/s; now nothing is told: the speed passed 11 m/s, and 60 s at a standstill is less than the 120 s hold.',
      [place(1, 'wells-roadside', 'Roadside Well', 0)],
      new Route(-1342).go(13, 100).stop(60).go(13, 60),
    ),
  )

  // A car parks 233 m short of a well; the driver walks to it at 1.3 m/s.
  out.push(
    trace(
      'driving-park-walk',
      'A car at 13 m/s parks 233 m short of a well and the driver walks on at 1.3 m/s. The smoothed speed reaches walking pace on the first step (t=90 s). The well is inside its radius from t=190 s, 100 s after slowing: still quiet. It is told at t=210 s, 120 s after slowing, when the latch lets go.',
      [place(1, 'wells-car-park', 'Car Park Well', 0)],
      new Route(-1208).go(13, 75).stop(10).go(1.3, 150),
    ),
  )

  // A short gap does not end the latch; ten minutes without a fix, ending at walking pace, does.
  out.push(
    trace(
      'driving-gap',
      'A car at 13 m/s; no fix for 100 s, then a walker inside the radius of Lane Well: quiet, because 100 s is not the 120 s hold and the latch holds while the smoothed speed is above 2.5 m/s (before the latch the second walking fix was told). Then 13 m/s again, no fix for 10 minutes, and one trusted walking fix 52 m from Far Well: told at once, because a gap longer than the hold that ends at walking pace ends the latch.',
      [place(1, 'wells-lane', 'Lane Well', -1000), place(2, 'wells-far', 'Far Well', 2000)],
      new Route(-2200).go(13, 60).gap(100, -1050, 1.3).go(1.3, 40).go(13, 60).gap(600, 1948, 1.3).go(1.3, 5),
    ),
  )

  // A queue: three minutes at 1.2 to 3.8 m/s after a drive, past a well.
  const queue = []
  for (let i = 0; i < 6; i++) queue.push(1.2, 1.2, 1.2, 3.8, 3.8, 3.8)
  out.push(
    trace(
      'driving-queue',
      'A car at 13 m/s joins a queue: three minutes of fixes at 1.2 and 3.8 m/s in turn, past a well. The smoothed speed stays under 6 m/s (before the latch the well was told) but goes over 2.5 m/s every 30 s, which starts the 120 s hold again, so nothing is told. Then the queue clears at 13 m/s.',
      [place(1, 'wells-bridge', 'Bridge Well', 0)],
      new Route(-1018).go(13, 65).pattern(queue).go(13, 30),
    ),
  )

  // A cyclist: 5.5 m/s with stops is told as before; 7 m/s is held back by the gate; back to 5.5 m/s, told at once.
  out.push(
    trace(
      'cycle-no-latch',
      'A cyclist at 5.5 m/s stops at lights for 30 s and is told of Ford Well as before the latch. At 7 m/s past Hill Well the 6 m/s gate holds the alert back. Back at 5.5 m/s, with a stop of 20 s, Mill Well is told at once: the speed never passed 11 m/s, so there is no two-minute wait.',
      [place(1, 'wells-ford', 'Ford Well', 0), place(2, 'wells-hill', 'Hill Well', 1200), place(3, 'wells-mill', 'Mill Well', 2400)],
      new Route(-400).go(5.5, 45).stop(30).go(5.5, 170).go(7, 100).go(5.5, 105).stop(20).go(5.5, 75),
    ),
  )

  // A cyclist down a long hill at 12 m/s for 30 s, then 5 m/s past a well.
  out.push(
    trace(
      'cycle-descent',
      'A cyclist goes down a long hill at 12 m/s for 30 s, then rides on at 5 m/s and passes a well 60 s later. Before the latch the well was told (the smoothed speed is under 6 m/s); now it is not: 12 m/s passed 11 m/s, and 5 m/s is not walking pace, so the latch holds.',
      [place(1, 'wells-valley', 'Valley Well', 0)],
      new Route(-762).go(12, 30).go(5, 120),
    ),
  )

  // Fast travel allowed: the latch changes nothing.
  out.push(
    trace(
      'vehicles-allowed',
      'Alerts at any speed (includeVehicles true). A car at 13 m/s is told of Road Well at once, of Junction Well on the fix that stops 45 m from it, and the driver, walking on at 1.3 m/s, is told of Field Well at once, with no two-minute wait: with fast travel allowed the latch changes nothing.',
      [place(1, 'wells-road', 'Road Well', -3),place(2, 'wells-junction', 'Junction Well', 1490), place(3, 'wells-field', 'Field Well', 1598)],
      new Route(-700).go(13, 165).stop(30).go(1.3, 60),
      true,
    ),
  )

  return out
}

// ---- writing, in the layout of the hand-written traces: one place and one step to a line ----
function inline(v) {
  if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`
  if (v !== null && typeof v === 'object') {
    const e = Object.entries(v)
    return e.length === 0 ? '{}' : `{ ${e.map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }`
  }
  return JSON.stringify(v)
}

export function render(t) {
  const lines = ['{']
  const keys = Object.keys(t)
  keys.forEach((k, i) => {
    const comma = i < keys.length - 1 ? ',' : ''
    const v = t[k]
    if (Array.isArray(v) && v.length > 0 && (k === 'layers' || k === 'places' || k === 'steps')) {
      lines.push(`  ${JSON.stringify(k)}: [`)
      v.forEach((x, j) => lines.push(`    ${inline(x)}${j < v.length - 1 ? ',' : ''}`))
      lines.push(`  ]${comma}`)
    } else {
      lines.push(`  ${JSON.stringify(k)}: ${inline(v)}${comma}`)
    }
  })
  lines.push('}')
  return `${lines.join('\n')}\n`
}

/** The file name and text of every trace this writes. */
export function files() {
  return build().map((t) => ({ name: t.name, file: new URL(`${t.name}.json`, TRACES), text: render(t) }))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  let stale = 0
  for (const f of files()) {
    if (check) {
      let have = null
      try {
        have = readFileSync(f.file, 'utf8')
      } catch {
        have = null
      }
      if (have !== f.text) {
        stale++
        console.log(`${f.name}: differs from what the generator writes`)
      }
    } else {
      writeFileSync(f.file, f.text)
      console.log(`wrote ${f.name}.json`)
    }
  }
  if (check) {
    console.log(stale === 0 ? 'the driving traces are what the generator writes' : `${stale} trace(s) differ`)
    process.exit(stale === 0 ? 0 : 1)
  }
}
