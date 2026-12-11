#!/usr/bin/env node
// Writes the thirteen driving traces of trips.md 6.3 (alerts.md 4.9) into ../traces/.
//
//   node core/fixtures/alerts/gen/driving.mjs           write the files
//   node core/fixtures/alerts/gen/driving.mjs --check   say whether the committed files are what this writes (exit 1 if not)
//
// The expected decisions are worked out here from the rules (alerts.md 4.4 steps 2, 4, 5, 5b, 10, 11, 13 to 15 and 4.6;
// the driving latch in its fourth version, after the three rounds of review 5, trips.md 6.2), not by running an engine:
// the smoothed speed, the window of fast travel, the walk judged whole from where it could begin (moved by two steps
// running over 3 m/s, and never ended at a step that is itself fast or of which nothing can be known), the five minutes
// and their starting again for a quarter of an hour, which places are inside their radius and which were told already.
// A fix may state its speed or not; without one the speed is worked out from the positions as step 5 does. The
// engines' tests then run the files in both languages.
//
// Each trace is also worked out a second time with the latch left out (the speed gate alone, as released before the
// latch), and the generator refuses to write a trace that does not prove what its row of trips.md 6.3 says.
//
// The scenarios are kept simple so that the model here stays small: one layer of holy wells (radius 100 m), every fix
// of accuracy 10 m (trusted, so one fix inside a radius is enough) except coarse ones, which change nothing; places on
// one north-south line, never two untold places inside at once, well apart in time so the hourly cap is never met,
// 10:00 UTC so quiet hours never apply, no jumps. Positions are on a grid of 1e-5 degree, except those of a wobbling walk
// (1e-7 degree), whose ends would otherwise always be a whole number of grid steps apart. The model refuses to write a
// trace that comes too near a threshold: a smoothed speed within 0.05 m/s of 6, a net speed within 0.05 m/s of 11 (or,
// while driving, of 6), a walk's net speed within 0.05 m/s of 3, a walk within 0.5 m of 80 m, a fix within 0.5 m of a
// radius or of twice the radius of a told place.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const HERE = new URL('./', import.meta.url)
const TRACES = new URL('../traces/', HERE)

// ---- the rules as the design gives them (alerts.md 4.2, 4.4, 4.6, 4.8; trips.md 6.2) ----
const R = 6371008.8
const RAD = Math.PI / 180
const RADIUS_M = 100 // a holy well at the "normal" nearness (4.6)
const LEAVE_FACTOR = 2
const FIX_MAX_ACC = 60
const TRUSTED_ACC = 25
const SPEED_GATE = 6.0
const SPEED_RESET_GAP_MS = 120000
const JUMP_SPEED = 55
const JUMP_WINDOW_MS = 20000
const LATCH = 11.0 // drivingLatchMps
const WINDOW_MS = 20000 // drivingWindowMs
const WALK_MPS = 2.0 // drivingWalkMps
const RIDE_MPS = 3.0 // drivingRideMps
const STEP_MIN_MS = 10000 // drivingStepMinMs
const WALK_M = 80 // drivingWalkM
const HOLD_MS = 300000 // drivingHoldMs
const MAX_HOLD_MS = 900000 // drivingMaxHoldMs
const MIN_GAP_MS = 60000

const LAT0 = 51.2
const LON = -1.8
const ACC = 10
const COARSE_ACC = 150
const POLICY_VERSION = 2

const round5 = (x) => Math.round(x * 1e5) / 1e5
/** The latitude `northM` metres north of the line's origin, to five decimals (1e-5 degree is 1.112 m). */
const latAt = (northM) => round5(LAT0 + northM / (R * RAD))
/** The same to seven decimals (1 cm), for a wobbling walk: on the 1.1 m grid every walk would be a whole number of steps. */
const latFine = (northM) => Math.round((LAT0 + northM / (R * RAD)) * 1e7) / 1e7
/** Distance of section 4.2 between two positions on the line (the same longitude). */
const dist = (lat1, lat2) => {
  const dLat = (lat2 - lat1) * RAD
  return R * Math.sqrt(dLat * dLat)
}

function place(n, id, name, northM) {
  return { n, id, name, kind: 'Holy well', layer: 0, tier: 1, access: 0, approx: false, lat: latAt(northM), lon: LON }
}

/** A route: the person's position along the line and time, and the fixes the phone gives on the way. */
class Route {
  constructor(northM) {
    this.t = 0
    this.north = northM
    this.items = [] // { t, north, speed, acc }
    this.started = false
  }
  /** A fix now: where the person is (or `north`), with the speed it states (null for none). */
  fix(speed, north = this.north, acc = ACC, fine = false) {
    this.items.push({ t: this.t, north, speed, acc, fine })
    this.started = true
    return this
  }
  /** A coarse fix now (too coarse to decide on), `offM` from where the person is. */
  coarse(offM = 0) {
    return this.fix(null, this.north + offM, COARSE_ACC)
  }
  /** The first fix if there is none yet, then `seconds` more at `speed`, one every `every` s, each stating `stated`. */
  go(speed, seconds, every = 5, stated = speed) {
    if (!this.started) this.fix(stated)
    for (let s = every; s <= seconds; s += every) {
      this.t += every * 1000
      this.north += speed * every
      this.fix(stated)
    }
    return this
  }
  /** One fix per entry of `speeds`, `every` s apart, each moving on at its own speed and stating it. */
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
  /**
   * Walking at `speed` for `seconds`, a fix every `every` s, as a phone reports a walk: each position `offsets[k]` m off
   * the true one along the line, each fix stating `stated[k]`.
   */
  wobble(speed, seconds, every, offsets, stated) {
    let k = 0
    for (let s = every; s <= seconds; s += every, k++) {
      this.t += every * 1000
      this.north += speed * every
      this.fix(stated[k % stated.length], this.north + offsets[k % offsets.length], ACC, true)
    }
    return this
  }
  /** `seconds` pass with no fix, in which the person moves `metres`. */
  quiet(seconds, metres = 0) {
    this.t += seconds * 1000
    this.north += metres
    return this
  }
}

const fmt = (x) => (Math.round(x * 1000) / 1000).toString()
const secs = (ms) => `${fmt(ms / 1000)} s`

/**
 * The expected decision of every fix, from the rules. `includeVehicles` as the trace's settings say; `latch` false
 * leaves step 5b out (the speed gate alone); `maxHoldMs` Infinity is the third version, whose hold started again with no
 * limit. Returns the steps with `expect` and a note where something changes, which fixes were driving, and throws when a
 * fix is too near a threshold.
 */
function decide(name, route, places, includeVehicles, latch = true, maxHoldMs = MAX_HOLD_MS) {
  const problems = []
  const near = (what, x, edge, within) => {
    if (Math.abs(x - edge) < within) problems.push(`${name}: ${what} ${x} is within ${within} of ${edge}`)
  }
  let last = null // the last accepted fix: { t, lat }
  let smooth = null
  // the driving state (trips.md 6.2)
  let driving = false
  let travelFrom = null
  let fastSeen = null
  let lastFast = null
  let lastLatch = null
  let walkFrom = null
  let fastSteps = 0
  let capNoted = false // for the notes only: the limit of the hold's starting again has been said
  let walkingSince = false // for the notes only: the fix before was a step of a walk that could still end driving
  const told = new Map() // id -> { left }
  let lastAlert = null
  const steps = []
  const drivingAt = []
  for (const it of route.items) {
    const lat = it.fine ? latFine(it.north) : latAt(it.north)
    const notes = []
    let expect
    if (last !== null && it.t <= last.t) throw new Error(`${name} t=${it.t}: a fix no later than the last is not modelled here`)
    if (it.acc > FIX_MAX_ACC) {
      // step 2: too coarse to decide on; the speed, the latch and the last position stay as they were
      notes.push(`accuracy ${it.acc} m: too coarse to decide on; nothing of the speed or the latch changes`)
      expect = { alert: null, reason: 'accuracy' }
    } else {
      const prev = last
      // step 4: the jump gate (no jump is modelled here)
      const dt = prev === null ? null : it.t - prev.t
      const d = prev === null ? 0 : dist(prev.lat, lat)
      if (dt !== null && dt <= JUMP_WINDOW_MS && (d / dt) * 1000 > JUMP_SPEED) throw new Error(`${name} t=${it.t}: a jump is not modelled here`)
      // step 5: the speed, stated or worked out from the positions
      let v = it.speed
      if (v === null && dt !== null && dt >= 1000 && dt <= SPEED_RESET_GAP_MS) v = (d / dt) * 1000
      if (dt !== null && dt > SPEED_RESET_GAP_MS) smooth = v
      else if (v !== null) smooth = smooth === null ? v : 0.5 * v + 0.5 * smooth
      if (smooth !== null) near(`t=${it.t}: the smoothed speed`, smooth, SPEED_GATE, 0.05)
      // step 5b: the driving latch
      if (latch) {
        const here = { t: it.t, lat }
        if (dt === null) {
          travelFrom = here
          fastSeen = null
          walkFrom = null
          fastSteps = 0
          walkingSince = false
        } else if (travelFrom === null) {
          travelFrom = here // the first step after a start of watching (never here: the generator does not start again)
        } else {
          const age = it.t - travelFrom.t
          if (age >= WINDOW_MS) {
            const vNet = (dist(travelFrom.lat, lat) * 1000) / age
            near(`t=${it.t}: the net speed`, vNet, LATCH, 0.05)
            // a fix on which the phone states a walking pace never counts towards driving
            const walkingNow = it.speed !== null && it.speed <= WALK_MPS
            // still faster than the gate while driving: the five minutes start again, for at most a quarter of an hour
            // after the last travel above the latch speed
            if (driving && !walkingNow) {
              near(`t=${it.t}: the net speed against the gate`, vNet, SPEED_GATE, 0.05)
              if (vNet > SPEED_GATE) {
                near(`t=${it.t}: the time since the last travel over 11 m/s`, it.t - lastLatch, maxHoldMs, 500)
                if (it.t - lastLatch < maxHoldMs) lastFast = it.t
                else if (!capNoted) {
                  capNoted = true
                  notes.push(`${fmt(vNet)} m/s over the last ${secs(age)}, but ${secs(it.t - lastLatch)} since the last travel over 11 m/s: the five minutes are no longer started again`)
                }
              }
            }
            if (vNet > LATCH && !walkingNow) {
              const stated = it.speed !== null && it.speed > LATCH
              const again = fastSeen !== null && it.t - fastSeen.t >= WINDOW_MS
              const vSince = again ? (dist(fastSeen.lat, lat) * 1000) / (it.t - fastSeen.t) : null
              if (vSince !== null) near(`t=${it.t}: the net speed since fast travel was seen`, vSince, LATCH, 0.05)
              if (stated || (again && vSince > LATCH)) {
                if (!driving) {
                  const why = stated ? `the phone says ${it.speed} m/s` : `${fmt(vSince)} m/s in the ${secs(it.t - fastSeen.t)} since it was first seen`
                  notes.push(`${fmt(vNet)} m/s over the last ${secs(age)}, and ${why}: driving`)
                }
                driving = true
                lastFast = it.t
                lastLatch = it.t
                capNoted = false
                travelFrom = here
                fastSeen = null
                walkFrom = null
                fastSteps = 0
                walkingSince = false
              } else if (again) {
                notes.push(`only ${fmt(vSince)} m/s since fast travel was seen: it did not go on, and is forgotten`)
                travelFrom = here
                fastSeen = null
              } else if (fastSeen === null) {
                fastSeen = here
                const says = it.speed === null ? 'states no speed' : `says ${it.speed} m/s`
                notes.push(`${fmt(vNet)} m/s over the last ${secs(age)}, but the phone ${says}: fast travel seen, not yet confirmed`)
              }
            } else {
              const why = vNet > LATCH ? `the phone says ${it.speed} m/s, a walking pace` : `${fmt(vNet)} m/s over the last ${secs(age)}`
              if (fastSeen !== null) notes.push(`${why}: the fast travel seen is forgotten`)
              travelFrom = here
              fastSeen = null
            }
          }
        }
        if (dt !== null) {
          if (driving) {
            // a step of which nothing can be known: no stated speed after a gap longer than the speed reset
            const gapUnknown = it.speed === null && dt > SPEED_RESET_GAP_MS
            // the step's own speed: stated, else worked out over a step of 10 s to 2 minutes, else unknown
            const vOwn = it.speed !== null ? it.speed : dt >= STEP_MIN_MS && dt <= SPEED_RESET_GAP_MS ? (d * 1000) / dt : null
            if (vOwn !== null) {
              near(`t=${it.t}: the step's own speed`, vOwn, RIDE_MPS, 0.05)
              fastSteps = vOwn > RIDE_MPS ? fastSteps + 1 : 0
            }
            const ownFast = vOwn !== null && vOwn > RIDE_MPS
            // the walk is judged whole: from walkFrom, the last fix that was plainly not walking, to this one
            let notWalking = fastSteps >= 2 || (smooth !== null && smooth > SPEED_GATE)
            if (fastSteps >= 2 && walkingSince && !(smooth !== null && smooth > SPEED_GATE)) {
              notes.push(`two steps running over 3 m/s (this one ${fmt(vOwn)} m/s): not walking, so a walk can begin only from here`)
            }
            let wAge = 0
            let wDist = 0
            if (walkFrom !== null && !notWalking) {
              wAge = it.t - walkFrom.t
              wDist = dist(walkFrom.lat, lat)
              if (wAge >= WINDOW_MS) {
                const vWalk = (wDist * 1000) / wAge
                near(`t=${it.t}: the net speed of the walk`, vWalk, RIDE_MPS, 0.05)
                if (vWalk > RIDE_MPS) {
                  notWalking = true
                  if (walkingSince) notes.push(`${fmt(vWalk)} m/s net over ${secs(wAge)} since t=${secs(walkFrom.t)}: not walking, so a walk can begin only from here`)
                }
              }
            }
            if (notWalking || walkFrom === null) {
              walkFrom = { t: it.t, lat }
              walkingSince = false
            } else {
              walkingSince = true
              if (wAge >= WINDOW_MS) near(`t=${it.t}: the walk`, wDist, WALK_M, 0.5)
              if (wAge >= WINDOW_MS && wDist >= WALK_M) {
                if (gapUnknown) {
                  notes.push(`${fmt(wDist)} m from where a walk could begin (t=${secs(walkFrom.t)}), but no speed is stated after a gap of ${secs(dt)}: nothing says this was walked, so driving does not end here, and the walk still counts from t=${secs(walkFrom.t)}`)
                } else if (ownFast) {
                  notes.push(`${fmt(wDist)} m from where a walk could begin (t=${secs(walkFrom.t)}), but this step itself is ${fmt(vOwn)} m/s: driving does not end at it`)
                } else {
                  driving = false
                  notes.push(`${fmt(wDist)} m from where a walk could begin (t=${secs(walkFrom.t)}), ${secs(wAge)} on: driving ends`)
                }
              }
            }
            if (driving && fastSeen === null && it.t - lastFast >= HOLD_MS) {
              driving = false
              notes.push(`5 minutes since the car last went faster than 6 m/s (t=${secs(lastFast)}): driving ends`)
            }
            if (!driving) {
              walkFrom = null
              fastSteps = 0
              walkingSince = false
            }
          }
        }
      }
      last = { t: it.t, lat }
      // step 8: leaving (only for the margin check: told places stay told for 14 days whatever happens)
      for (const p of places) {
        const e = told.get(p.id)
        if (!e || e.left) continue
        const dd = dist(lat, p.lat)
        near(`t=${it.t}: the distance from ${p.id}`, dd, LEAVE_FACTOR * RADIUS_M, 0.5)
        if (dd > LEAVE_FACTOR * RADIUS_M) e.left = true
      }
      // step 10: the speed gate and the latch
      const fast = smooth !== null && smooth > SPEED_GATE
      const inside = placesInside(lat, places, near, it.t)
      if (!includeVehicles && (fast || driving)) {
        expect = { alert: null, reason: 'speed' }
        const untold = inside.filter((p) => !told.has(p.id))
        if (!fast && untold.length > 0) {
          const s = smooth === null ? 'no smoothed speed' : `smoothed ${fmt(smooth)} m/s`
          notes.push(`${s}: the speed gate would let ${untold[0].name} through, but the latch holds`)
        }
      } else {
        // steps 11 to 15: inside a radius, not told (a told place stays told: 14 days), trusted, the minimum gap
        const kept = inside.filter((p) => !told.has(p.id))
        if (kept.length === 0) expect = { alert: null, reason: 'idle' }
        else if (it.acc > TRUSTED_ACC) throw new Error('every accepted fix here is trusted')
        else if (lastAlert !== null && it.t - lastAlert < MIN_GAP_MS) expect = { alert: null, reason: 'rate_gap' }
        else {
          if (kept.length > 1) throw new Error(`${name} t=${it.t}: two places at once is not modelled here`)
          expect = { alert: { kind: 'single', placeIds: [kept[0].id] }, reason: null }
          told.set(kept[0].id, { left: false })
          lastAlert = it.t
          notes.push(`${fmt(dist(lat, kept[0].lat))} m from ${kept[0].name}: told`)
        }
      }
    }
    const step = { t: it.t }
    if (notes.length > 0) step.note = notes.join('; ')
    step.fix = { lat, lon: LON, acc: it.acc, speed: it.speed }
    step.expect = expect
    steps.push(step)
    drivingAt.push(driving)
  }
  if (problems.length > 0) throw new Error(problems.join('\n'))
  return { steps, drivingAt }
}

function placesInside(lat, places, near, t) {
  const out = []
  for (const p of places) {
    const d = dist(lat, p.lat)
    near(`t=${t}: the distance from ${p.id}`, d, RADIUS_M, 0.5)
    if (d <= RADIUS_M) out.push(p)
  }
  return out
}

// ---- what a trace proves (trips.md 6.3), checked before it is written ----

/** The decisions of a run as one word a fix: ALERT:id, or the reason. */
const words = (steps) => steps.map((s) => (s.expect.alert ? `ALERT:${s.expect.alert.placeIds[0]}` : s.expect.reason))
/** The time of the first alert for `id` (or of any alert), or null. */
const firstAlert = (steps, id = null) => steps.find((s) => s.expect.alert && (id === null || s.expect.alert.placeIds[0] === id))?.t ?? null
const must = (name, ok, what) => {
  if (!ok) throw new Error(`${name} does not prove its row of trips.md 6.3: ${what}`)
}

function trace(name, about, places, route, prove, includeVehicles = false) {
  const run = decide(name, route, places, includeVehicles)
  const gate = decide(name, route, places, includeVehicles, false)
  const unlimited = () => decide(name, route, places, includeVehicles, true, Infinity)
  prove({ run, gate, unlimited, route, must: (ok, what) => must(name, ok, what) })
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
    steps: run.steps,
  }
}

/** The index of the fix at time `t`. */
const indexAt = (route, t) => route.items.findIndex((it) => it.t === t)

// ---- the thirteen scenarios (trips.md 6.3) ----

/** Each trace with what it proves, worked out by `trace`: the decisions with the latch and with the speed gate alone. */
export function proofs() {
  return scenarios().map((s) => {
    const run = decide(s.name, s.route, s.places, s.includeVehicles)
    const gate = decide(s.name, s.route, s.places, s.includeVehicles, false)
    return {
      name: s.name,
      sameAsGate: words(run.steps).join() === words(gate.steps).join(),
      everDriving: run.drivingAt.some((x) => x),
      unstated: s.route.items.some((it) => it.speed === null && it.acc <= FIX_MAX_ACC),
    }
  })
}

function scenarios() {
  const out = []
  const add = (name, about, places, route, prove, includeVehicles = false) => out.push({ name, about, places, route, prove, includeVehicles })

  // A car at 13 m/s stops at lights 40 m short of a well for three minutes, a fix every 5 s; then it stops again 40 m
  // short of another well with no fix at all while it stands, and pulls away at 2 m/s.
  {
    const r = new Route(-820).go(13, 60).stop(180).go(13, 60).go(13, 100)
    const p = r.north // the last fix before the second stop, at 13 m/s
    r.quiet(190, 25).fix(2).go(1.6, 5, 5, 2).pattern([5, 9, 13, 13, 13])
    add(
      'driving-lights',
      'A car at 13 m/s for a minute (driving from the look at t=20 s) stops at lights 43 m short of Roadside Well for three minutes, a fix every 5 s at speed 0, and drives on past it at 13 m/s: nothing is told. Standing still is not walking, and three minutes are less than the five after the car last went faster than 6 m/s. Then it stops 40 m short of Signal Well with no fix at all for three minutes (a still Android phone gets none) and pulls away at 2 m/s (stated; 1.6 m/s over the ground), then faster: nothing is told; 33 m from where a walk could begin are no walk, and the 5 m/s that follows moves that start. The speed gate alone would have told both wells at the lights.',
      [place(1, 'wells-roadside', 'Roadside Well', 3), place(2, 'wells-signal', 'Signal Well', p + 55)],
      r,
      ({ run, gate, must }) => {
        must(firstAlert(run.steps) === null, 'nothing is told')
        must(firstAlert(gate.steps, 'wells-roadside') !== null && firstAlert(gate.steps, 'wells-signal') !== null, 'the gate alone would tell both wells')
      },
    )
  }

  // A car parks 123 m short of a well and the driver walks on at 1.3 m/s; later a second drive, parked, sat 110 s with no
  // fix, and the same walk to another well.
  {
    const r = new Route(-900).go(13, 60)
    const park1 = r.north
    r.stop(10).go(1.3, 130).go(13, 60)
    const park2 = r.north
    r.stop(5).quiet(110).go(1.3, 100)
    add(
      'driving-park-walk',
      'A car at 13 m/s parks 123 m short of Car Park Well and the driver walks on at 1.3 m/s, a fix every 5 s. The well is inside its radius from 26 m on, but nothing is told until the person is 80 m from where the walk could begin, the car (84.5 m, the first fix past 80 m from where the car stood; its smoothed speed was still over the gate there), when the latch lets go and the well is told. Then a second drive, parked 123 m short of Gate Well; the driver sits 110 s with no fix and walks the same way: the well is told after the same 80 m, not two minutes later. The speed gate alone would have told each well 26 m into the walk.',
      [place(1, 'wells-car-park', 'Car Park Well', park1 + 123), place(2, 'wells-gate', 'Gate Well', park2 + 123)],
      r,
      ({ run, gate, route, must }) => {
        for (const [id, park] of [['wells-car-park', park1], ['wells-gate', park2]]) {
          const t = firstAlert(run.steps, id)
          must(t !== null, `${id} is told`)
          const walked = route.items[indexAt(route, t)].north - park
          const before = route.items[indexAt(route, t) - 1].north - park
          must(walked >= WALK_M && before < WALK_M, `${id} is told at the first fix 80 m from where the walk began (${walked} m; ${before} m before)`)
          must(firstAlert(gate.steps, id) < t, `the gate alone tells ${id} sooner`)
        }
      },
    )
  }

  // The walk of driving-park-walk as a phone reports it: positions a few metres out from fix to fix, a stated speed
  // that wanders; at a fix every 5 s, then (after another drive) at a fix a second.
  {
    const offsets = [0, 2.5, -3, 1, 3.5, -2, 0.5, -3.5, 2, -1]
    const stated = [1.4, 0.8, 2.6, 1.9, 1.1, 2.2, 1.6, 1.0, 2.4]
    const r = new Route(-900).go(13, 60)
    const stop1 = r.north
    r.stop(10).wobble(1.4, 140, 5, offsets, stated).go(13, 60)
    const stop2 = r.north
    r.stop(10).wobble(1.4, 120, 1, offsets.map((o) => o + 0.5), stated).go(13, 60)
    const stop3 = r.north
    // the third part states no speed on the walk, as a phone may not: positions up to 0.7 m out, a fix a second
    r.stop(10).wobble(1.4, 120, 1, [0, 0.7, -0.4, 0.3, -0.7, 0, 0.5, -0.5, 0.6, -0.2], [null])
    const wells = [['wells-wobble-a', stop1], ['wells-wobble-b', stop2], ['wells-wobble-c', stop3]]
    add(
      'driving-walk-wobble',
      'The walk of driving-park-walk as a phone reports it. A car at 13 m/s parks 120 m short of Wobble Well A; the driver walks at 1.4 m/s, a fix every 5 s, each position up to 3.5 m off the true one and the stated speed wandering between 0.8 and 2.6 m/s. Only the two ends of the walk count, so the wobble does not matter: the well is told at the first fix 80 m from where the car stood (the car is where the walk could begin: its smoothed speed was still over the gate there), about a minute after parking, not five. Then another drive, parked 90 m short of Wobble Well B (inside its radius), and the same walk with a fix every second: told the same way, 80 m on, not at the stop. Then a third drive, parked 90 m short of Wobble Well C, and a walk whose fixes, a second apart and up to 0.7 m out, state no speed at all: a step of a second is too short for its own speed to count, so again only the two ends of the walk do, and the well is told 80 m on. The speed gate alone would have told each well as soon as it was inside its radius.',
      [place(1, 'wells-wobble-a', 'Wobble Well A', stop1 + 120), place(2, 'wells-wobble-b', 'Wobble Well B', stop2 + 90), place(3, 'wells-wobble-c', 'Wobble Well C', stop3 + 90)],
      r,
      ({ run, gate, route, must }) => {
        must(route.items.filter((it) => it.t > route.items.findLast((x) => x.north === stop3 && x.speed === 0).t).every((it) => it.speed === null), 'the third walk states no speed')
        for (const [id, stop] of wells) {
          const t = firstAlert(run.steps, id)
          must(t !== null, `${id} is told`)
          const i = indexAt(route, t)
          must(route.items[i].north - stop >= WALK_M && route.items[i - 1].north - stop < WALK_M, `${id} is told at the first fix 80 m from where the car stood`)
          const stoppedAt = route.items.find((it) => it.north === stop && it.speed === 0).t
          must(t - stoppedAt < 120000, `${id} is told within two minutes of parking (${(t - stoppedAt) / 1000} s), not after five`)
          must(firstAlert(gate.steps, id) < t, `the gate alone tells ${id} sooner`)
        }
        must(route.items.some((it, k) => k > 0 && Math.abs(it.north - route.items[k - 1].north) > 5 && it.speed !== null && it.speed < 3), 'the positions really wobble')
      },
    )
  }

  // A car parks beside a well and the person stands there.
  {
    const r = new Route(-820).go(13, 60).stop(320)
    add(
      'driving-park-stand',
      'A car at 13 m/s parks 43 m short of Lay-by Well (it last went faster than 6 m/s at the look at t=60 s) and the person stands there, a fix every 5 s at speed 0 (a phone that keeps giving positions, as an iPhone with the app open does): nothing is told until 5 minutes after that, at t=360 s, when the well is told. Standing still is not walking, so only the five minutes end the quiet.',
      [place(1, 'wells-lay-by', 'Lay-by Well', 3)],
      r,
      ({ run, must }) => must(firstAlert(run.steps) === 60000 + HOLD_MS, 'the well is told 5 minutes after the last fast travel'),
    )
  }

  // A short gap ending on foot; then a long one.
  {
    const r = new Route(-1000).go(13, 60)
    const p0 = r.north
    r.quiet(100, 20).fix(1.3).go(1.3, 90).go(13, 60)
    const p1 = r.north
    r.quiet(600, 2000).fix(1.3).go(1.3, 10)
    add(
      'driving-gap',
      'A car at 13 m/s; no fix for 100 s, in which it parks 15 m on and the driver gets out, then walking at 1.3 m/s from 20 m past the last fix of the drive, inside the radius of Lane Well. The first walking fix still has a smoothed speed over the gate, so the walk can begin only there: quiet until the walk is 80 m from it (84.5 m, at the fourteenth walking fix), then told. The speed gate alone would have told it at the second walking fix. Then 13 m/s again, no fix for 10 minutes (2 km covered, 3.3 m/s), and one trusted walking fix 52 m from Far Well: told at once, since 5 minutes have passed since the car last went faster than 6 m/s.',
      [place(1, 'wells-lane', 'Lane Well', p0 + 70), place(2, 'wells-far', 'Far Well', p1 + 2052)],
      r,
      ({ run, gate, route, must }) => {
        const lane = firstAlert(run.steps, 'wells-lane')
        const w0 = p0 + 20 // the first walking fix
        must(lane !== null && route.items[indexAt(route, lane)].north - w0 >= WALK_M, 'Lane Well is told once the walk is 80 m from the first walking fix')
        must(route.items[indexAt(route, lane) - 1].north - w0 < WALK_M, 'and not before')
        must(firstAlert(gate.steps, 'wells-lane') < lane, 'the gate alone tells Lane Well sooner')
        const far = firstAlert(run.steps, 'wells-far')
        must(far !== null && route.items[indexAt(route, far) - 1].north === p1, 'Far Well is told at the first fix after the 10 minutes')
      },
    )
  }

  // A fast car with no accepted fix for six minutes.
  {
    const r = new Route(-10700).go(25, 60)
    r.quiet(180, 4500).coarse().quiet(180, 4500).fix(null).go(25, 25, 5, null)
    add(
      'driving-gap-fast',
      'A car at 25 m/s for a minute (driving); then no accepted fix for 6 minutes (one coarse fix of 150 m in the middle changes nothing), and a fix with no stated speed 9 km on, 60 m short of Tunnel Well. There is no speed (none stated, and none can be worked out over a gap of over 2 minutes), so the speed gate is open, and the five minutes since the car last went faster than 6 m/s have passed; but the window sees 9 km in 6 minutes, 25 m/s, so fast travel is seen and holds the quiet. The next fix, 125 m on in 5 s, is quiet as well (the gate: 25 m/s worked out), and the look 20 s after the gap confirms the fast travel. The speed gate alone would have told the well at the gap.',
      [place(1, 'wells-tunnel', 'Tunnel Well', -140)],
      r,
      ({ run, gate, route, must }) => {
        const i = route.items.findIndex((it) => it.north === -200)
        must(route.items[i].speed === null && route.items[i - 1].acc > FIX_MAX_ACC, 'the fix after the gap states no speed and follows a coarse one')
        must(run.steps[i].expect.reason === 'speed' && run.steps[i + 1].expect.reason === 'speed', 'the fix after the gap and the next are quiet')
        must(firstAlert(run.steps) === null, 'nothing is told')
        must(firstAlert(gate.steps) === route.items[i].t, 'the gate alone tells the well at the gap')
      },
    )
  }

  // A car stops at lights for two and a half minutes with no fix (a still Android phone), and pulls away (review 5's
  // third round, N1).
  {
    const r = new Route(-1300).go(13, 60).pattern([8, 3.5, 0])
    const stop = r.north
    r.quiet(150, 90).fix(null).quiet(20, 260).fix(null)
    add(
      'driving-pull-away',
      'A car at 13 m/s for a minute (driving), slowing to lights (8, then 3.5 m/s: two steps running over 3 m/s, so a walk could begin only there) and stopped. No fix for 150 s (a still Android phone gets none); the car pulls away, and the first fix, 90 m past the stop and 40 m short of Lights Well, is a network position with no stated speed. Over a gap of more than 2 minutes nothing says how those 90 m were covered, so the speed gate is open and the fix is 90 m from where a walk could begin, but it cannot end the quiet: no alert, still driving. The next fix, 260 m on in 20 s, states no speed either and is quiet (13 m/s worked out). As third built, that first fix was taken for a walk and the well was told in the moving car; the speed gate alone tells it there too.',
      [place(1, 'wells-lights', 'Lights Well', stop + 130)],
      r,
      ({ run, gate, route, must }) => {
        const i = indexAt(route, route.items.at(-2).t)
        must(route.items[i].speed === null && route.items[i].t - route.items[i - 1].t > 120000, 'the first fix after the stop states no speed, after a gap of over 2 minutes')
        must(run.steps[i].expect.reason === 'speed' && run.drivingAt[i] && run.steps[i + 1].expect.reason === 'speed', 'that fix and the next are quiet, and driving')
        must(firstAlert(run.steps) === null, 'nothing is told')
        must(firstAlert(gate.steps) === route.items[i].t, 'the gate alone tells the well at the first fix after the stop')
      },
    )
  }

  // A queue of stop and go after a drive, past a well.
  {
    const queue = []
    for (let i = 0; i < 6; i++) queue.push(0, 1, 1.5, 4, 3.5, 1)
    const r = new Route(-1100).go(13, 60)
    const q0 = r.north
    r.pattern(queue).go(13, 30)
    add(
      'driving-queue',
      'A car at 13 m/s joins a queue past Bridge Well: three minutes of stop and go, a fix every 5 s at 0, 1, 1.5, 4, 3.5 and 1 m/s in turn (55 m every 30 s). Nothing is told: every move is two steps running over 3 m/s, so a walk can begin only after it, and never gets 80 m from there; and three minutes are less than five. The queue clears at 13 m/s. The speed gate alone would have told the well in the queue.',
      [place(1, 'wells-bridge', 'Bridge Well', q0 + 156)],
      r,
      ({ run, gate, must }) => {
        must(firstAlert(run.steps) === null, 'nothing is told')
        must(firstAlert(gate.steps) !== null, 'the gate alone tells the well')
      },
    )
  }

  // A faster road, then streets at 8 m/s with a stop of a minute every two minutes, a well beside each stop.
  {
    const r = new Route(-2000).go(13, 120)
    const stops = []
    for (let c = 0; c < 4; c++) {
      if (c > 0) r.pattern([4]) // pulling away
      r.go(8, c > 0 ? 55 : 60)
      stops.push(r.north)
      r.stop(60)
    }
    r.pattern([4]).go(8, 55)
    add(
      'driving-slow-town',
      'A car at 13 m/s for two minutes (driving from the look at t=20 s), then nine minutes of streets at 8 m/s (under 25 mph, over 13 mph) with a stop of 60 s every two minutes, 30 m short of a well each time. At every stop the smoothed speed falls under the gate, but the car is still driving: each move faster than 13 mph started the five minutes again, so nothing is told, long after the faster road. The speed gate alone would have told every well.',
      stops.map((s, k) => place(k + 1, `wells-town-${k + 1}`, `Town Well ${k + 1}`, s + 30)),
      r,
      ({ run, gate, route, must }) => {
        must(firstAlert(run.steps) === null, 'nothing is told')
        must(stops.every((s, k) => firstAlert(gate.steps, `wells-town-${k + 1}`) !== null), 'the gate alone tells every well')
        must(route.items.every((it, k) => it.speed !== 0 || it.t < 120000 || run.drivingAt[k]), 'driving at every stop')
        must(route.items.at(-1).t > 120000 + 300000 + 120000, 'the streets go on well past five minutes after the faster road')
      },
    )
  }

  // A walker who has not driven; one position lands far off.
  {
    const r = new Route(-700).go(1.4, 180, 20, null)
    r.quiet(20, 28).fix(null, r.north - 500).go(1.4, 200, 20, null)
    add(
      'driving-outlier',
      'A walker at 1.4 m/s who has not driven, a fix every 20 s with no stated speed (an Android phone at its slowest level). At t=200 s one position lands 500 m behind (472 m from the fix before, 23.6 m/s) and the next is back. The window sees fast travel at the outlier, but the look at the next fix finds 1.4 m/s over 40 s and forgets it: never latched. The speed gate, with the speeds worked out from those positions, holds three fixes back (as released); Way Well, ahead, is told at t=260 s, exactly when the speed gate alone tells it. (The rule first built took the smoothed 12.5 m/s for a drive and kept the walker quiet past the well.)',
      [place(1, 'wells-way', 'Way Well', -300)],
      r,
      ({ run, gate, must }) => {
        must(run.drivingAt.every((x) => !x), 'never latched')
        must(words(run.steps).join() === words(gate.steps).join(), 'every decision is the speed gate alone')
        must(firstAlert(run.steps) !== null, 'the well is told')
      },
    )
  }

  // A cyclist: 5.5 m/s with stops; 7 m/s; three seconds at 12 m/s.
  {
    const r = new Route(-400).go(5.5, 45).stop(30).go(5.5, 170).go(7, 100).go(5.5, 105).stop(20).go(5.5, 75)
    r.pattern([12, 12, 12], 1)
    const burst = r.north
    r.go(5, 120)
    add(
      'cycle-no-latch',
      'A cyclist at 5.5 m/s stops at lights for 30 s and is told of Ford Well as before the latch. At 7 m/s past Hill Well the 6 m/s gate holds the alert back. Back at 5.5 m/s, with a stop of 20 s, Mill Well is told at once. Then three seconds at 12 m/s, a fix a second (the phone states 12 m/s, but 20 s of travel are nowhere near 11 m/s net), and 5 m/s past Dale Well: told as soon as the gate opens. Never latched: every decision is the speed gate alone.',
      [place(1, 'wells-ford', 'Ford Well', 0), place(2, 'wells-hill', 'Hill Well', 1200), place(3, 'wells-mill', 'Mill Well', 2400), place(4, 'wells-dale', 'Dale Well', burst + 160)],
      r,
      ({ run, gate, must }) => {
        must(run.drivingAt.every((x) => !x), 'never latched')
        must(words(run.steps).join() === words(gate.steps).join(), 'every decision is the speed gate alone')
        must(['wells-ford', 'wells-mill', 'wells-dale'].every((id) => firstAlert(run.steps, id) !== null), 'Ford, Mill and Dale Wells are told')
        must(firstAlert(run.steps, 'wells-hill') === null, 'Hill Well, passed at 7 m/s, is not')
      },
    )
  }

  // A cyclist down a long hill at 12 m/s for a minute.
  {
    const r = new Route(-1000).go(12, 60)
    const p0 = r.north
    r.go(5, 420)
    // the second part: another descent, then 19 minutes at 7 m/s (over the gate), then a climb at 3.5 m/s
    r.go(12, 60)
    const d2 = r.t // the end of the second descent
    r.go(7, 1140, 6) // a fix every 6 s: the looks fall 24 s apart, clear of the quarter of an hour exactly
    const c0 = r.north
    r.go(3.5, 200)
    add(
      'cycle-descent',
      'A cyclist goes down a long hill at 12 m/s for a minute (driving, by the rule: 20 s of net travel over 11 m/s, and the phone says 12 m/s), then rides on at 5 m/s. Valley Well, passed from 40 s after the descent, is not told: 5 m/s is under the gate but not walking. Meadow Well, reached 340 s after the descent, is told: 5 m/s does not start the five minutes again, and the five after the descent (t=60 s) ended at t=360 s. The speed gate alone would have told Valley Well. Then a second descent at 12 m/s for a minute, 19 minutes on the flat at 7 m/s, and a climb at 3.5 m/s past Climb Well, reached 21 minutes after the descent: told. The rides at 7 m/s start the five minutes again only for a quarter of an hour after the descent, so the quiet ends 20 minutes after it, on the climb; as third built (the hold started again with no limit) the well was not told.',
      [place(1, 'wells-valley', 'Valley Well', p0 + 310), place(2, 'wells-meadow', 'Meadow Well', p0 + 1790), place(3, 'wells-climb', 'Climb Well', c0 + 3.5 * 120 + 105)],
      r,
      ({ run, gate, unlimited, must }) => {
        must(firstAlert(run.steps, 'wells-valley') === null && firstAlert(gate.steps, 'wells-valley') !== null, 'Valley Well is held back by the latch alone')
        must(firstAlert(run.steps, 'wells-meadow') !== null, 'Meadow Well is told')
        const climb = firstAlert(run.steps, 'wells-climb')
        must(climb !== null && Math.round((climb - d2) / 60000) === 21, `Climb Well is told 21 minutes after the second descent (${climb === null ? '-' : (climb - d2) / 1000} s)`)
        must(climb === firstAlert(gate.steps, 'wells-climb'), 'when the speed gate alone tells it')
        must(firstAlert(unlimited().steps, 'wells-climb') === null, 'with no limit to the hold starting again it is not told')
      },
    )
  }

  // Fast travel allowed: the latch changes nothing.
  {
    const r = new Route(-700).go(13, 165).stop(30).go(1.3, 60)
    add(
      'vehicles-allowed',
      'Alerts at any speed (includeVehicles true). A car at 13 m/s is told of Road Well at once, of Junction Well on the fix that stops 45 m from it, and the driver, walking on at 1.3 m/s, is told of Field Well at once: with fast travel allowed the latch changes nothing, though it runs.',
      [place(1, 'wells-road', 'Road Well', -3), place(2, 'wells-junction', 'Junction Well', 1490), place(3, 'wells-field', 'Field Well', 1598)],
      r,
      ({ run, gate, must }) => {
        must(run.drivingAt.some((x) => x), 'the latch runs')
        must(words(run.steps).join() === words(gate.steps).join(), 'every decision is as without the latch')
        must(run.steps.filter((s) => s.expect.alert).length === 3, 'three wells are told')
      },
      true,
    )
  }

  return out
}

export function build() {
  return scenarios().map((s) => trace(s.name, s.about, s.places, s.route, s.prove, s.includeVehicles))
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
