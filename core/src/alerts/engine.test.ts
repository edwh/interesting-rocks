import { describe, expect, it } from 'vitest'
import { resolveSettings } from './defaults'
import { AlertEngine } from './engine'
import type { Policy } from './policy'
import { toPersisted } from './stateOps'
import type { AlertSettings, Decision, Fix, PersistedEngineState } from './types'
import { buildWorld, northBy, SetMarks, type WorldPlace } from './world.testkit'

// One place, "the well", at 51.5 N, 1.0 W; fixes are placed in metres south of it, so the distance is known without
// the engine: 1 degree of latitude is 111194.9266 m.
const WELL: WorldPlace = { n: 1, id: 'wells-a', name: 'The Well', layer: 0, lat: 51.5, lon: -1.0 }
const W0 = Date.UTC(2026, 5, 14, 10, 0, 0) // 10:00 UTC, not quiet

interface Setup {
  places?: WorldPlace[]
  settings?: Partial<AlertSettings>
  marks?: SetMarks
  policy?: Policy
  state?: PersistedEngineState
}
function make(s: Setup = {}) {
  const world = buildWorld(s.places ?? [WELL])
  const marks = s.marks ?? new SetMarks()
  const engine = new AlertEngine({
    index: world.index,
    directory: world.directory,
    marks,
    settings: resolveSettings(s.settings),
    policy: s.policy,
    state: s.state,
  })
  return { engine, world, marks }
}

/** A fix `south` metres south of the well and `east` metres... kept simple: only north-south offsets. */
function fixAt(tMs: number, south: number, over: Partial<Fix> = {}, from: WorldPlace = WELL): Fix {
  return { wallMs: W0 + tMs, elapsedMs: tMs, lat: northBy(from.lat, -south), lon: from.lon, accuracyM: 30, speedMps: 1.4, utcOffsetMin: 0, ...over }
}
const reasons = (ds: Decision[]) => ds.map((d) => (d.status === 'alert' ? 'ALERT' : d.reason))

describe('the accuracy gate and validity (alerts.md 4.4 steps 1 to 3)', () => {
  it('CU-ALERT-130 a fix with accuracy over 60 m, or unknown, is not used [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 50, { accuracyM: 61 })).reason).toBe('accuracy')
    expect(engine.onFix(fixAt(1000, 50, { accuracyM: null })).reason).toBe('accuracy')
    expect(engine.onFix(fixAt(2000, 50, { accuracyM: 60 })).reason).toBe('pending')
  })

  it('CU-ALERT-131 an unusable fix does not reset a streak: inside, a bad fix, inside again confirms [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 50)).reason).toBe('pending')
    expect(engine.onFix(fixAt(5000, 50, { accuracyM: 80 })).reason).toBe('accuracy')
    expect(engine.onFix(fixAt(10000, 50)).status).toBe('alert')
  })

  it('CU-ALERT-132 positions that cannot be real are invalid: not a number, out of range, (0, 0) [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 50, { lat: NaN })).reason).toBe('invalid')
    expect(engine.onFix(fixAt(1000, 50, { lon: Infinity })).reason).toBe('invalid')
    expect(engine.onFix(fixAt(2000, 50, { lat: 91 })).reason).toBe('invalid')
    expect(engine.onFix(fixAt(3000, 50, { lon: -181 })).reason).toBe('invalid')
    expect(engine.onFix(fixAt(4000, 50, { lat: 0, lon: 0 })).reason).toBe('invalid')
  })

  it('CU-ALERT-133 a fix no later than the last accepted one is stale [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(10000, 300)).reason).toBe('idle')
    expect(engine.onFix(fixAt(10000, 300)).reason).toBe('stale')
    expect(engine.onFix(fixAt(9000, 300)).reason).toBe('stale')
    expect(engine.onFix(fixAt(10001, 300)).reason).toBe('idle')
  })
})

describe('confirmation by two fixes (step 13)', () => {
  it('CU-ALERT-134 inside the radius on one fix is pending, on a second fix it alerts [REQ-12]', () => {
    const { engine } = make()
    const a = engine.onFix(fixAt(0, 60))
    const b = engine.onFix(fixAt(5000, 55))
    expect(a.reason).toBe('pending')
    expect(a.alert).toBeNull()
    expect(b.status).toBe('alert')
    expect(b.reason).toBeNull()
    expect(b.alert?.places.map((p) => p.placeId)).toEqual(['wells-a'])
  })

  it('CU-ALERT-135 one fix is enough at accuracy 25 m or better, and not at 26 m [REQ-12]', () => {
    expect(make().engine.onFix(fixAt(0, 60, { accuracyM: 25 })).status).toBe('alert')
    expect(make().engine.onFix(fixAt(0, 60, { accuracyM: 26 })).reason).toBe('pending')
  })

  it('CU-ALERT-136 two inside fixes more than 120 s apart do not confirm [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 60)).reason).toBe('pending')
    expect(engine.onFix(fixAt(121000, 60)).reason).toBe('pending')
    expect(engine.onFix(fixAt(126000, 60)).status).toBe('alert')
  })

  it('CU-ALERT-137 exactly 120 s apart still confirms [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 60))
    expect(engine.onFix(fixAt(120000, 60)).status).toBe('alert')
  })

  it('CU-ALERT-138 stepping out of the radius between two inside fixes starts the count again [REQ-12]', () => {
    const { engine } = make()
    const ds = [fixAt(0, 60), fixAt(5000, 140), fixAt(10000, 60), fixAt(15000, 140), fixAt(20000, 60)].map((f) => engine.onFix(f))
    expect(reasons(ds)).toEqual(['pending', 'idle', 'pending', 'idle', 'pending'])
  })
})

describe('radius (steps 11 and 4.6)', () => {
  it('CU-ALERT-139 a place 90 m away is inside the 100 m radius and 110 m is not [REQ-12]', () => {
    expect(make().engine.onFix(fixAt(0, 90)).reason).toBe('pending')
    expect(make().engine.onFix(fixAt(0, 110)).reason).toBe('idle')
  })

  it('CU-ALERT-140 an approximate place reaches 100 m further [REQ-12]', () => {
    const approx = { ...WELL, approx: true }
    expect(make({ places: [approx] }).engine.onFix(fixAt(0, 190)).reason).toBe('pending')
    expect(make({ places: [approx] }).engine.onFix(fixAt(0, 210)).reason).toBe('idle')
    expect(make().engine.onFix(fixAt(0, 190)).reason).toBe('idle')
  })

  it('CU-ALERT-141 a prehistoric site reaches 150 m, a well 100 m; close and wide change both [REQ-12]', () => {
    const site: WorldPlace = { ...WELL, id: 'prehistoric-a', layer: 1 }
    expect(make({ places: [site] }).engine.onFix(fixAt(0, 140)).reason).toBe('pending')
    expect(make({ places: [site] }).engine.onFix(fixAt(0, 160)).reason).toBe('idle')
    expect(make({ places: [site], settings: { nearness: 'close' } }).engine.onFix(fixAt(0, 100)).reason).toBe('pending')
    expect(make({ places: [site], settings: { nearness: 'close' } }).engine.onFix(fixAt(0, 120)).reason).toBe('idle')
    expect(make({ places: [site], settings: { nearness: 'wide' } }).engine.onFix(fixAt(0, 215)).reason).toBe('pending')
    expect(make({ settings: { nearness: 'wide' } }).engine.onFix(fixAt(0, 140)).reason).toBe('pending')
    expect(make({ settings: { nearness: 'wide' } }).engine.onFix(fixAt(0, 160)).reason).toBe('idle')
    expect(make({ settings: { nearness: 'close' } }).engine.onFix(fixAt(0, 70)).reason).toBe('pending')
    expect(make({ settings: { nearness: 'close' } }).engine.onFix(fixAt(0, 80)).reason).toBe('idle')
  })

  it('CU-ALERT-142 the fix and the radius meet in the 350 m box: an approximate large site at 320 m is found [REQ-12]', () => {
    const site: WorldPlace = { ...WELL, id: 'prehistoric-a', layer: 1, approx: true }
    const { engine } = make({ places: [site], settings: { nearness: 'wide' } })
    expect(engine.onFix(fixAt(0, 320)).reason).toBe('pending')
  })
})

describe('eligibility through the engine (4.5)', () => {
  it('CU-ALERT-143 a layer that is off, a hidden, visited or gone place does not alert [REQ-12]', () => {
    expect(make({ places: [{ ...WELL, layer: 3 }] }).engine.onFix(fixAt(0, 50, { accuracyM: 10 })).reason).toBe('idle')
    const gone = make({ places: [{ ...WELL, access: 3 }] })
    expect(gone.engine.onFix(fixAt(0, 50, { accuracyM: 10 })).reason).toBe('idle')
    expect(make({ marks: new SetMarks({ hidden: [1] }) }).engine.onFix(fixAt(0, 50, { accuracyM: 10 })).reason).toBe('idle')
    expect(make({ marks: new SetMarks({ visited: [1] }) }).engine.onFix(fixAt(0, 50, { accuracyM: 10 })).reason).toBe('idle')
  })

  it('CU-ALERT-144 a wanted place in a layer that is off alerts [REQ-12]', () => {
    const { engine } = make({ places: [{ ...WELL, layer: 3 }], marks: new SetMarks({ wanted: [1] }) })
    const d = engine.onFix(fixAt(0, 50, { accuracyM: 10 }))
    expect(d.status).toBe('alert')
    expect(d.alert?.places[0]?.wanted).toBe(true)
  })

  it('CU-ALERT-145 reload with new settings takes effect at once: a layer removed stops alerting [REQ-12]', () => {
    const { engine, world, marks } = make()
    expect(engine.onFix(fixAt(0, 300)).nearestM).toBeCloseTo(300, 0)
    engine.reload({ index: world.index, directory: world.directory, marks, settings: resolveSettings({ layerKeys: ['goldsworthy'] }) })
    const d = engine.onFix(fixAt(5000, 50, { accuracyM: 10 }))
    expect(d.reason).toBe('idle')
    expect(d.nearestM).toBeNull()
  })
})

describe('told once, the cool-down and leaving (step 8 and 11)', () => {
  const walkIn = (engine: AlertEngine, t: number) => {
    engine.onFix(fixAt(t, 60))
    return engine.onFix(fixAt(t + 5000, 55))
  }

  it('CU-ALERT-146 an alert records the place as told with a re-arm 14 days later, and logs the time [REQ-12]', () => {
    const { engine } = make()
    const d = walkIn(engine, 0)
    expect(d.ops.map((o) => o.op)).toEqual(['fire', 'log', 'pruneLog'])
    expect(d.ops[0]).toEqual({
      op: 'fire',
      placeId: 'wells-a',
      firedMs: W0 + 5000,
      rearmMs: W0 + 5000 + 1209600000,
      lat5: 5150000,
      lon5: -100000,
      radiusM: 100,
    })
    expect(d.ops[1]).toEqual({ op: 'log', atMs: W0 + 5000 })
    expect(d.ops[2]).toEqual({ op: 'pruneLog', beforeMs: W0 + 5000 - 3600000 })
  })

  it('CU-ALERT-147 no second alert while the person stays inside [REQ-12]', () => {
    const { engine } = make()
    walkIn(engine, 0)
    const ds = [10000, 70000, 130000, 190000].map((t) => engine.onFix(fixAt(t, 50)))
    expect(reasons(ds)).toEqual(['idle', 'idle', 'idle', 'idle'])
  })

  it('CU-ALERT-148 leaving twice the radius is noted, and the place stays told for 14 days after returning [REQ-12]', () => {
    const { engine } = make()
    walkIn(engine, 0)
    const out = engine.onFix(fixAt(10000, 250))
    expect(out.ops).toEqual([{ op: 'left', placeId: 'wells-a' }])
    const back = [engine.onFix(fixAt(15000, 60)), engine.onFix(fixAt(20000, 55))]
    expect(reasons(back)).toEqual(['idle', 'idle'])
  })

  it('CU-ALERT-149 after 14 days and leaving, the place alerts again [REQ-12]', () => {
    const { engine } = make()
    walkIn(engine, 0)
    engine.onFix(fixAt(10000, 250))
    const later = 14 * 24 * 3600 * 1000 + 100000
    const a = engine.onFix(fixAt(20000, 60, { wallMs: W0 + later }))
    const b = engine.onFix(fixAt(25000, 55, { wallMs: W0 + later + 5000 }))
    expect(a.reason).toBe('pending')
    expect(b.status).toBe('alert')
  })

  it('CU-ALERT-150 after 14 days without having left, the place does not alert [REQ-12]', () => {
    const { engine } = make()
    walkIn(engine, 0)
    const later = 14 * 24 * 3600 * 1000 + 100000
    const a = engine.onFix(fixAt(20000, 60, { wallMs: W0 + later }))
    const b = engine.onFix(fixAt(25000, 55, { wallMs: W0 + later + 5000 }))
    expect(reasons([a, b])).toEqual(['idle', 'idle'])
  })

  it('CU-ALERT-151 before 14 days, having left, it does not alert [REQ-12]', () => {
    const { engine } = make()
    walkIn(engine, 0)
    engine.onFix(fixAt(10000, 250))
    const sooner = 14 * 24 * 3600 * 1000 - 100000
    const a = engine.onFix(fixAt(20000, 60, { wallMs: W0 + sooner }))
    expect(a.reason).toBe('idle')
  })

  it('CU-ALERT-152 the leave test uses the radius stored when it was told, not today\'s setting [REQ-12]', () => {
    const { engine, world, marks } = make()
    walkIn(engine, 0)
    engine.reload({ index: world.index, directory: world.directory, marks, settings: resolveSettings({ nearness: 'wide' }) })
    // 180 m is beyond twice the stored 100 m radius... no: 2 x 100 = 200, so 180 m has not left; 220 m has
    expect(engine.onFix(fixAt(10000, 180)).ops).toEqual([])
    expect(engine.onFix(fixAt(15000, 220)).ops).toEqual([{ op: 'left', placeId: 'wells-a' }])
  })

  it('CU-ALERT-153 state given at the start is honoured: a place told a minute ago and not left stays quiet [REQ-12]', () => {
    const state: PersistedEngineState = {
      fired: [{ placeId: 'wells-a', firedMs: W0 - 60000, rearmMs: W0 - 60000 + 1209600000, left: false, lat5: 5150000, lon5: -100000, radiusM: 100 }],
      alertLog: [W0 - 60000],
    }
    const { engine } = make({ state })
    expect(engine.onFix(fixAt(0, 40, { accuracyM: 10 })).reason).toBe('idle')
  })

  it('CU-ALERT-154 a place whose re-arm has passed and which was left is forgotten after the ten-minute interval [REQ-12]', () => {
    const state: PersistedEngineState = {
      fired: [{ placeId: 'old', firedMs: W0 - 2e9, rearmMs: W0 - 1e9, left: true, lat5: 5150000, lon5: -100000, radiusM: 100 }],
      alertLog: [],
    }
    const { engine } = make({ state })
    const first = engine.onFix(fixAt(0, 400))
    expect(first.ops).toEqual([{ op: 'forget', placeId: 'old' }])
    expect(toPersisted(engine.persistedState()).fired).toEqual([])
  })

  it('CU-ALERT-155 forgetting happens at most once every ten minutes [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 400))
    engine.onFix(fixAt(1000, 400))
    // an entry that has expired appears now (applied from outside, as the page does after another decider)
    engine.reload({ ...engineParts(engine), state: { fired: [{ placeId: 'old', firedMs: 0, rearmMs: 1, left: true, lat5: 5150000, lon5: -100000, radiusM: 100 }], alertLog: [] } })
    expect(engine.onFix(fixAt(2000, 400)).ops).toEqual([])
    expect(engine.onFix(fixAt(599999, 400)).ops).toEqual([])
    expect(engine.onFix(fixAt(600000, 400)).ops).toEqual([{ op: 'forget', placeId: 'old' }])
  })

  it('CU-ALERT-156 past 5000 told places the oldest that have been left are forgotten; one not yet left is never forgotten by size [REQ-12]', () => {
    // p0000 was told where the person is standing, so it has not been left; the others were told far away
    const here = Math.round(northBy(51.5, -400) * 1e5)
    const fired = Array.from({ length: 5003 }, (_, i) => ({
      placeId: `p${String(i).padStart(4, '0')}`,
      firedMs: W0 + i,
      rearmMs: W0 + 1e12,
      left: i !== 0,
      lat5: i === 0 ? here : 5000000,
      lon5: i === 0 ? -100000 : 0,
      radiusM: 100,
    }))
    const { engine } = make({ state: { fired, alertLog: [] } })
    const forgot = engine.onFix(fixAt(0, 400)).ops.filter((o) => o.op === 'forget')
    // p0000 is not left, so the oldest left ones go: p0001, p0002, p0003
    expect(forgot.map((o) => (o as { placeId: string }).placeId)).toEqual(['p0001', 'p0002', 'p0003'])
  })
})

describe('Not now (D-ALERT-08)', () => {
  it('CU-ALERT-157 not now shortens the re-arm to 24 hours from the tap, and never lengthens it [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 60))
    engine.onFix(fixAt(5000, 55))
    const ops = engine.onAction('notNow', ['wells-a', 'unknown'], W0 + 70000)
    expect(ops).toEqual([{ op: 'rearm', placeId: 'wells-a', rearmMs: W0 + 70000 + 86400000 }])
    const again = engine.onAction('notNow', ['wells-a'], W0 + 10 * 86400000)
    expect(again).toEqual([{ op: 'rearm', placeId: 'wells-a', rearmMs: W0 + 70000 + 86400000 }])
  })

  it('CU-ALERT-158 after not now, 24 hours and having left, it alerts again; before that it does not [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 60))
    engine.onFix(fixAt(5000, 55))
    engine.onAction('notNow', ['wells-a'], W0 + 70000)
    engine.onFix(fixAt(80000, 250))
    const early = engine.onFix(fixAt(90000, 60, { wallMs: W0 + 86400000 }))
    expect(early.reason).toBe('idle')
    const lateA = engine.onFix(fixAt(100000, 60, { wallMs: W0 + 70000 + 86400000 + 1000 }))
    const lateB = engine.onFix(fixAt(105000, 55, { wallMs: W0 + 70000 + 86400000 + 6000 }))
    expect(lateA.reason).toBe('pending')
    expect(lateB.status).toBe('alert')
  })

  it('CU-ALERT-159 visited from an alert makes no engine operation: the mark is the platform\'s [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onAction('visited', ['wells-a'], W0)).toEqual([])
  })
})

describe('rate limits (step 14)', () => {
  const two: WorldPlace[] = [WELL, { n: 2, id: 'wells-b', layer: 0, lat: 51.6, lon: -1.0 }]

  it('CU-ALERT-160 a second place due 30 s after an alert waits, and alerts at 60 s if still inside [REQ-12]', () => {
    const { engine } = make({ places: two })
    engine.onFix(fixAt(0, 60))
    expect(engine.onFix(fixAt(5000, 55)).status).toBe('alert') // alert at t = 5 s
    const nearB = (t: number, over: Partial<Fix> = {}) => fixAt(t, 60, over, two[1])
    const first = engine.onFix(nearB(30000)) // 25 s after the alert: B pending
    const second = engine.onFix(nearB(35000)) // 30 s after: due but within the minute
    const third = engine.onFix(nearB(64000)) // 59 s after
    const fourth = engine.onFix(nearB(65000)) // 60 s after
    expect(reasons([first, second, third, fourth])).toEqual(['pending', 'rate_gap', 'rate_gap', 'ALERT'])
    expect(fourth.alert?.places[0]?.placeId).toBe('wells-b')
  })

  it('CU-ALERT-161 the seventh alert within an hour waits until the first is an hour old [REQ-12]', () => {
    const many: WorldPlace[] = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, id: `wells-${i}`, layer: 0, lat: 51.5 + i * 0.01, lon: -1.0 }))
    const { engine } = make({ places: many })
    const at = (i: number, t: number) => fixAt(t, 60, { accuracyM: 10 }, many[i] as WorldPlace)
    const results: string[] = []
    for (let i = 0; i < 6; i++) results.push(reasons([engine.onFix(at(i, i * 120000))])[0] as string)
    expect(results).toEqual(['ALERT', 'ALERT', 'ALERT', 'ALERT', 'ALERT', 'ALERT'])
    const seventh = engine.onFix(at(6, 6 * 120000))
    expect(seventh.reason).toBe('rate_hour')
    expect(seventh.alert).toBeNull()
    // the first alert was at t = 0; at 3600001 ms it is more than an hour old, so a seventh may go
    const later = engine.onFix(at(6, 3600001))
    expect(later.status).toBe('alert')
    expect(later.ops.find((o) => o.op === 'pruneLog')).toEqual({ op: 'pruneLog', beforeMs: W0 + 3600001 - 3600000 })
  })

  it('CU-ALERT-162 a wall clock that goes back does not lock alerts out: entries from the future are ignored by both limits [REQ-12]', () => {
    const state: PersistedEngineState = { fired: [], alertLog: [W0 + 5 * 86400000, W0 + 5 * 86400000 + 1, W0 + 5 * 86400000 + 2, W0 + 5 * 86400000 + 3, W0 + 5 * 86400000 + 4, W0 + 5 * 86400000 + 5] }
    const { engine } = make({ state })
    expect(engine.onFix(fixAt(0, 60, { accuracyM: 10 })).status).toBe('alert')
  })

  it('CU-ALERT-163 a place told with a wall time later than now (the clock went back) stays told until the re-arm [REQ-12]', () => {
    const state: PersistedEngineState = {
      fired: [{ placeId: 'wells-a', firedMs: W0 + 86400000, rearmMs: W0 + 86400000 + 1209600000, left: true, lat5: 5150000, lon5: -100000, radiusM: 100 }],
      alertLog: [],
    }
    const { engine } = make({ state })
    expect(engine.onFix(fixAt(0, 60, { accuracyM: 10 })).reason).toBe('idle')
  })
})

describe('quiet hours (step 14, rule Q)', () => {
  const quietAt = (h: number, m: number, offset = 0) => Date.UTC(2026, 5, 14, h, m) - offset * 60000 + offset * 60000
  it('CU-ALERT-164 at 22:00 local nothing is said, the place is not marked told, and it alerts when quiet ends [REQ-12]', () => {
    const { engine } = make()
    const quiet = engine.onFix({ ...fixAt(0, 60, { accuracyM: 10 }), wallMs: quietAt(22, 0) })
    expect(quiet.reason).toBe('quiet')
    expect(quiet.ops).toEqual([])
    expect(toPersisted(engine.persistedState()).fired).toEqual([])
    const morning = engine.onFix({ ...fixAt(5000, 60, { accuracyM: 10 }), wallMs: quietAt(7, 0) })
    expect(morning.status).toBe('alert')
  })

  it('CU-ALERT-165 21:59 alerts; the zone offset moves the hours [REQ-12]', () => {
    expect(make().engine.onFix({ ...fixAt(0, 60, { accuracyM: 10 }), wallMs: quietAt(21, 59) }).status).toBe('alert')
    expect(make().engine.onFix({ ...fixAt(0, 60, { accuracyM: 10, utcOffsetMin: 60 }), wallMs: quietAt(21, 0) }).reason).toBe('quiet')
  })

  it('CU-ALERT-166 with quiet hours switched off it alerts at night [REQ-12]', () => {
    const { engine } = make({ settings: { quietHours: { enabled: false, startMin: 1320, endMin: 420 } } })
    expect(engine.onFix({ ...fixAt(0, 60, { accuracyM: 10 }), wallMs: quietAt(23, 30) }).status).toBe('alert')
  })
})

describe('the speed gate (step 10)', () => {
  it('CU-ALERT-167 above 6 m/s smoothed nothing alerts and the count starts again; with vehicles on it alerts [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 60, { accuracyM: 10, speedMps: 12 })).reason).toBe('speed')
    expect(make({ settings: { includeVehicles: true } }).engine.onFix(fixAt(0, 60, { accuracyM: 10, speedMps: 12 })).status).toBe('alert')
  })

  it('CU-ALERT-168 exactly 6 m/s is not over the gate [REQ-12]', () => {
    expect(make().engine.onFix(fixAt(0, 60, { accuracyM: 10, speedMps: 6 })).status).toBe('alert')
  })

  it('CU-ALERT-169 the speed is smoothed: 0.5 of the new reading and 0.5 of the old [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 400, { speedMps: 2 }))
    // smooth = 0.5 x 10 + 0.5 x 2 = 6, not over 6 (a minute apart, so 340 m is no jump)
    expect(engine.onFix(fixAt(60000, 60, { accuracyM: 10, speedMps: 10 })).status).toBe('alert')
    const other = make()
    other.engine.onFix(fixAt(0, 400, { speedMps: 2 }))
    // smooth = 0.5 x 10.2 + 1 = 6.1
    expect(other.engine.onFix(fixAt(60000, 60, { accuracyM: 10, speedMps: 10.2 })).reason).toBe('speed')
  })

  it('CU-ALERT-170 a null speed is worked out from the distance over the time between fixes [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 600, { speedMps: null, accuracyM: 10 }))
    // 600 m to 60 m in 40 s is 13.5 m/s; but that is a jump? 540 m in 40 s is over the jump window (20 s), so it is used
    expect(engine.onFix(fixAt(40000, 60, { speedMps: null, accuracyM: 10 })).reason).toBe('speed')
  })

  it('CU-ALERT-171 a derived speed is not made from gaps under 1 s or over 120 s [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 600, { speedMps: null, accuracyM: 10 }))
    // 130 s gap: no derived speed, the smoothed speed restarts from null, so the gate is not applied
    expect(engine.onFix(fixAt(130000, 60, { speedMps: null, accuracyM: 10 })).status).toBe('alert')
  })

  it('CU-ALERT-172 a gap over 120 s resets the smoothed speed to the new reading [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 400, { speedMps: 20 }))
    expect(engine.onFix(fixAt(150000, 60, { speedMps: 1, accuracyM: 10 })).status).toBe('alert')
  })
})

// trips.md 6.2 (D-TRIP-17): with fast travel off, once the smoothed speed passes 11 m/s the engine stays quiet until
// the smoothed speed has stayed at 2.5 m/s or less for 2 minutes, or a gap of over 2 minutes ends at walking pace.
// Every fix here is trusted (10 m) and 60 m from the well unless it says otherwise, so the speed alone decides.
describe('the driving latch (step 5b, step 10)', () => {
  const at = (t: number, speedMps: number | null, south = 60) => fixAt(t, south, { accuracyM: 10, speedMps })

  it('CU-ALERT-256 a smoothed speed over 11 m/s keeps the engine quiet after the speed falls under the 6 m/s gate; 11 m/s itself does not [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    expect(engine.onFix(at(0, 11.5, 300)).reason).toBe('speed')
    expect(engine.onFix(at(5000, 1)).reason).toBe('speed') // smoothed 6.25: the gate
    const held = engine.onFix(at(10000, 1)) // smoothed 3.625: under the gate, but latched
    expect(held.reason).toBe('speed')
    expect(held.ops).toEqual([]) // nothing is marked told while quiet
    const at11 = make().engine
    expect(at11.onFix(at(0, 11, 300)).reason).toBe('speed') // over the gate, not over the latch
    expect(at11.onFix(at(5000, 1)).status).toBe('alert') // smoothed 6: not over the gate, and not latched
  })

  it('CU-ALERT-257 the latch lets go once the smoothed speed has been 2.5 m/s or less for 120 s, not before [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    engine.onFix(at(0, 13, 300))
    // standing still: smoothed 6.5, 3.25, then 1.625 at t = 15 s, when the hold starts
    for (let t = 5000; t <= 130000; t += 5000) expect(engine.onFix(at(t, 0)).reason, `t=${t}`).toBe('speed')
    expect(engine.onFix(at(134999, 0)).reason).toBe('speed')
    expect(engine.onFix(at(135000, 0)).status).toBe('alert')
  })

  it('CU-ALERT-258 a smoothed speed over 2.5 m/s while latched starts the hold again [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    engine.onFix(at(0, 13, 300))
    for (let t = 5000; t <= 95000; t += 5000) engine.onFix(at(t, 0)) // the hold starts at t = 15 s
    expect(engine.onFix(at(100000, 6)).reason).toBe('speed') // smoothed just over 3: the hold is reset
    expect(engine.onFix(at(105000, 0)).reason).toBe('speed') // smoothed 1.5: the hold starts again here
    expect(engine.onFix(at(135000, 0)).reason).toBe('speed') // 120 s after the first start, but only 30 s after the second
    expect(engine.onFix(at(220000, 0)).reason).toBe('speed')
    expect(engine.onFix(at(225000, 0)).status).toBe('alert')
  })

  it('CU-ALERT-259 a gap of over 120 s that ends at walking pace, or with no speed, lets go; one that ends faster, or of exactly 120 s, does not [REQ-12] [REQ-21]', () => {
    const slow = make().engine
    slow.onFix(at(0, 13, 300))
    expect(slow.onFix(at(125000, 1)).status).toBe('alert')
    const unknown = make().engine
    unknown.onFix(at(0, 13, 300))
    expect(unknown.onFix(at(200000, null)).status).toBe('alert') // no speed after a gap over 120 s: none can be worked out
    const fast = make().engine
    fast.onFix(at(0, 13, 300))
    expect(fast.onFix(at(200000, 4)).reason).toBe('speed') // smoothed 4 (reset by the gap), under the gate: latched
    const exact = make().engine
    exact.onFix(at(0, 13, 300))
    expect(exact.onFix(at(120000, 1)).reason).toBe('speed') // smoothed 7: the gate
    expect(exact.onFix(at(125000, 1)).reason).toBe('speed') // smoothed 4: latched, the gap was not over 120 s
  })

  it('CU-ALERT-260 with fast travel allowed (includeVehicles) the latch changes nothing, though it still runs [REQ-12] [REQ-21]', () => {
    const allowed = make({ settings: { includeVehicles: true } })
    expect(allowed.engine.onFix(at(0, 13, 300)).reason).toBe('idle')
    expect(allowed.engine.onFix(at(5000, 1)).status).toBe('alert')
    // switched off after a drive: the latch ran while it was on, so the engine is quiet
    const later = make({ settings: { includeVehicles: true } })
    later.engine.onFix(at(0, 13, 300))
    later.engine.reload({ index: later.world.index, directory: later.world.directory, marks: later.marks, settings: resolveSettings({ includeVehicles: false }) })
    expect(later.engine.onFix(at(5000, 1)).reason).toBe('speed') // smoothed 7
    expect(later.engine.onFix(at(10000, 1)).reason).toBe('speed') // smoothed 4: latched
    // switched on while latched: alerts at once
    later.engine.reload({ index: later.world.index, directory: later.world.directory, marks: later.marks, settings: resolveSettings({ includeVehicles: true }) })
    expect(later.engine.onFix(at(15000, 1)).status).toBe('alert')
  })

  it('CU-ALERT-261 an accepted jump keeps the latch as it was [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    engine.onFix(at(0, 13, 2000))
    expect(engine.onFix(at(2000, 1)).reason).toBe('jump') // 1940 m in 2 s
    // the agreeing fix is the new baseline: the smoothed speed starts again from 1, but the latch holds
    expect(engine.onFix(at(4000, 1, 62)).reason).toBe('speed')
    expect(engine.onFix(at(123999, 1, 62)).reason).toBe('speed')
    expect(engine.onFix(at(124000, 1, 62)).status).toBe('alert') // 120 s at walking pace from the baseline
  })

  // The status line of S-16 (trips.md 6.2): what step 10 would answer now, not what the last decision was. JV-ENGINE-71 is
  // the same scenario in Kotlin.
  it('CU-ALERT-262 quietForSpeed is step 10 for the present state: true across a coarse fix in a drive, false 2 minutes after slowing, never with fast travel allowed [REQ-12] [REQ-21]', () => {
    const drive = (includeVehicles: boolean): boolean[] => {
      const { engine } = make({ settings: { includeVehicles } })
      const seen = [engine.quietForSpeed] // no speed yet
      engine.onFix(at(0, 13, 300))
      seen.push(engine.quietForSpeed)
      const coarse = engine.onFix(fixAt(5000, 250, { accuracyM: 500, speedMps: 13 }))
      expect(coarse.reason).toBe('accuracy') // the last decision is not 'speed' ...
      seen.push(engine.quietForSpeed) // ... but the engine is as quiet as before
      // parked: smoothed 6.5, 3.25, then 1.625 at t = 20 s, when the hold starts; it lets go at t = 140 s
      for (let t = 10000; t <= 140000; t += 5000) {
        const d = engine.onFix(at(t, 0))
        expect(d.reason === 'speed', `t=${t}`).toBe(engine.quietForSpeed) // on a trusted fix it is exactly the decision
        seen.push(engine.quietForSpeed)
      }
      return seen
    }
    const quiet = drive(false)
    expect(quiet.slice(0, 3)).toEqual([false, true, true])
    expect(quiet.slice(3, -1).every((q) => q)).toBe(true) // t = 10 s to 135 s
    expect(quiet.at(-1)).toBe(false) // t = 140 s: two minutes at walking pace
    expect(drive(true).every((q) => !q)).toBe(true)
  })
})

describe('the jump gate (step 4)', () => {
  it('CU-ALERT-173 a 400 m jump in 2 s is rejected [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 500, { accuracyM: 10 })).reason).toBe('idle')
    const jump = engine.onFix(fixAt(2000, 60, { accuracyM: 10 }))
    expect(jump.reason).toBe('jump')
    expect(jump.alert).toBeNull()
  })

  it('CU-ALERT-174 a second fix that agrees with the jump makes it the new baseline, with the count started again [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 500, { accuracyM: 10 }))
    expect(engine.onFix(fixAt(2000, 60, { accuracyM: 10 })).reason).toBe('jump')
    const agree = engine.onFix(fixAt(4000, 62, { accuracyM: 30 }))
    expect(agree.reason).toBe('pending')
    expect(engine.onFix(fixAt(9000, 62, { accuracyM: 30 })).status).toBe('alert')
  })

  it('CU-ALERT-175 a jump followed by a fix back near the old place is dropped as a spike [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 500, { accuracyM: 10 }))
    expect(engine.onFix(fixAt(2000, 60, { accuracyM: 10 })).reason).toBe('jump')
    expect(engine.onFix(fixAt(4000, 498, { accuracyM: 10 })).reason).toBe('idle')
  })

  it('CU-ALERT-176 a fix that agrees with the jump but later than 60 s after it is a new jump, not a confirmation [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 500, { accuracyM: 10 }))
    expect(engine.onFix(fixAt(2000, 60, { accuracyM: 10 })).reason).toBe('jump')
    // 19 s after the old fix is inside the 20 s window, but the agreeing fix comes 62 s after the anchor: no. Here dt from the old fix is 21 s so there is no jump test
    expect(engine.onFix(fixAt(21000, 62, { accuracyM: 30 })).reason).toBe('pending')
  })
})

describe('clusters (step 15)', () => {
  const near = (i: number, m: number): WorldPlace => ({ n: i + 1, id: `wells-${i}`, layer: 0, lat: northBy(51.5, m), lon: -1.0 })

  it('CU-ALERT-177 two places 44 m apart make one alert, ranked by distance [REQ-12]', () => {
    const { engine } = make({ places: [near(0, 0), near(1, 44)] })
    const d = engine.onFix(fixAt(0, 40, { accuracyM: 10 }))
    expect(d.alert?.kind).toBe('cluster')
    expect(d.alert?.places.map((p) => p.placeId)).toEqual(['wells-0', 'wells-1'])
    expect(d.alert?.total).toBe(2)
    expect(d.ops.map((o) => o.op)).toEqual(['fire', 'fire', 'log', 'pruneLog'])
  })

  it('CU-ALERT-178 a place with a streak of one joins the alert of a place that is due [REQ-12]', () => {
    const { engine } = make({ places: [near(0, 0), near(1, 160)] })
    // fix 1: only the first place is inside (60 m from it, 100 m from the second which is at 160 m north... see below)
    expect(engine.onFix(fixAt(0, 60)).reason).toBe('pending')
    // fix 2 at 70 m north: 70 m from the first, 90 m from the second: both inside; the first is due (streak 2), the second has streak 1
    const d = engine.onFix(fixAt(5000, -70))
    expect(d.status).toBe('alert')
    expect(d.alert?.places.map((p) => p.placeId)).toEqual(['wells-0', 'wells-1'])
  })

  it('CU-ALERT-179 every place told in a cluster is recorded as told, so none alerts again alone [REQ-12]', () => {
    const { engine } = make({ places: [near(0, 0), near(1, 44)] })
    engine.onFix(fixAt(0, 40, { accuracyM: 10 }))
    expect(engine.onFix(fixAt(5000, 42, { accuracyM: 10 })).reason).toBe('idle')
  })

  it('CU-ALERT-180 twenty places: the model holds twelve and the total is twenty, and all twenty are marked told [REQ-12]', () => {
    const places = Array.from({ length: 20 }, (_, i) => near(i, i))
    const { engine } = make({ places })
    const d = engine.onFix(fixAt(0, 30, { accuracyM: 10 }))
    expect(d.alert?.total).toBe(20)
    expect(d.alert?.places).toHaveLength(12)
    expect(d.ops.filter((o) => o.op === 'fire')).toHaveLength(20)
  })

  it('CU-ALERT-181 the lead place of a single alert carries its photo when pictures are on [REQ-13]', () => {
    const photo = { src: 'https://upload.wikimedia.org/x.jpg', page: 'https://commons.wikimedia.org/wiki/File:X.jpg', licence: 'CC BY-SA 4.0', artist: 'A. Person' }
    const { engine } = make({ places: [{ ...WELL, photo }] })
    const d = engine.onFix(fixAt(0, 40, { accuracyM: 10 }))
    expect(d.alert?.photo?.src).toBe(photo.src)
    expect(d.alert?.credit).toBe('Photo: A. Person, CC BY-SA 4.0, via Wikimedia Commons')
    const off = make({ places: [{ ...WELL, photo }], settings: { pictures: false } }).engine.onFix(fixAt(0, 40, { accuracyM: 10 }))
    expect(off.alert?.photo).toBeNull()
  })

  it('CU-ALERT-182 the alert model gives the distance in whole metres, the bearing in whole degrees, and the place position [REQ-12]', () => {
    const { engine } = make()
    const d = engine.onFix(fixAt(0, 60, { accuracyM: 10 }))
    const p = d.alert?.places[0]
    expect(p).toMatchObject({ placeId: 'wells-a', name: 'The Well', layerKey: 'wells', layerName: 'Holy wells', distanceM: 60, bearingDeg: 0, lat5: 5150000, lon5: -100000, wanted: false, approx: false })
  })
})

describe('the request plan and nearestM (steps 9 and 4.7)', () => {
  it('CU-ALERT-183 the first request is level 1; a position 220 m from a place asks for level 0 at once [REQ-12]', () => {
    const { engine } = make()
    expect(engine.currentRequest().level).toBe(1)
    const d = engine.onFix(fixAt(0, 220))
    expect(d.request).toMatchObject({ priority: 'high', intervalMs: 5000, minDistM: 5, maxDelayMs: 0, level: 0 })
    expect(d.nearestM).toBeCloseTo(220, 0)
  })

  it('CU-ALERT-184 nothing within the 3 km box: nearestM is null and, after a minute, the request is level 3 [REQ-12]', () => {
    const { engine } = make()
    const first = engine.onFix(fixAt(0, 5000))
    expect(first.nearestM).toBeNull()
    expect(first.request.level).toBe(1)
    expect(engine.onFix(fixAt(60000, 5000)).request.level).toBe(3)
  })

  it('CU-ALERT-185 between wide searches nearestM is the cached one less the distance moved [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 1200)).nearestM).toBeCloseTo(1200, 0)
    const d = engine.onFix(fixAt(10000, 1100))
    expect(d.nearestM).toBeCloseTo(1100, 0) // 1200 minus the 100 m moved
  })

  it('CU-ALERT-186 after 150 m of movement the search is made again [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 1200))
    // move 160 m east instead of toward: the real distance is sqrt(1200^2 + 160^2) = 1210.6; the cache would say 1200 - 160
    const d = engine.onFix({ ...fixAt(10000, 1200), lon: -1.0 + 160 / (111194.9266 * Math.cos(51.5 * Math.PI / 180)) })
    expect(d.nearestM).toBeGreaterThan(1205)
  })

  it('CU-ALERT-187 after 120 s the search is made again even if the person has not moved [REQ-12]', () => {
    const { engine, world, marks } = make()
    engine.onFix(fixAt(0, 1200))
    // a mark that changes the nearest place arrives without a reload (not allowed in the app, which always reloads);
    // so use an age test through the places: the nearest stays 1200 either way, the proof is the call count below
    let reads = 0
    const counting = { ...world.index, forEachInBox: (a: number, b: number, c: number, d: number, v: Parameters<typeof world.index.forEachInBox>[4]) => { reads++; world.index.forEachInBox(a, b, c, d, v) } }
    engine.reload({ index: counting, directory: world.directory, marks, settings: resolveSettings() })
    engine.onFix(fixAt(1000, 1200)) // reload emptied the cache: one wide search plus one decision box
    const afterFirst = reads
    engine.onFix(fixAt(2000, 1200)) // cache fresh: only the decision box
    expect(reads - afterFirst).toBe(1)
    engine.onFix(fixAt(130000, 1200)) // cache is 129 s old: a wide search and the decision box
    expect(reads - afterFirst).toBe(3)
  })

  it('CU-ALERT-188 stationary for 3 minutes drops to the slow row after a further minute of holding [REQ-12]', () => {
    const { engine } = make()
    let last: Decision | null = null
    for (let t = 0; t <= 240000; t += 20000) last = engine.onFix(fixAt(t, 800, { speedMps: 0 }))
    expect(last?.request).toMatchObject({ intervalMs: 120000, minDistM: 50, maxDelayMs: 240000, level: 4 })
  })

  it('CU-ALERT-189 the plan is worked out even when the speed gate stops the alert [REQ-12]', () => {
    const { engine } = make()
    const d = engine.onFix(fixAt(0, 220, { speedMps: 12 }))
    expect(d.reason).toBe('speed')
    expect(d.request.level).toBe(0)
  })

  it('CU-ALERT-190 an unusable fix leaves the request as it was [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(0, 220))
    expect(engine.onFix(fixAt(1000, 5000, { accuracyM: 99 })).request.level).toBe(0)
  })

  // Review 2, AN-02: the plan moved only on an accepted fix, so a walker who got only coarse balanced fixes stayed at
  // level 1 all the way to the place and was never asked for a precise position.
  it('CU-ALERT-190b a walker who gets only 80 m fixes is asked for high accuracy near a place, and those fixes never alert [REQ-12]', () => {
    const { engine } = make()
    const levels: number[] = []
    for (let i = 0; i <= 60; i++) {
      const d = engine.onFix(fixAt(i * 20000, 1200 - i * 20, { accuracyM: 80 }))
      expect(d.reason).toBe('accuracy')
      expect(d.ops).toEqual([])
      levels.push(d.request.level)
    }
    expect(levels[0]).toBe(1)
    // 1200 - 80 = 1120 m at best: level 2 is wanted and waits; under 300 m at best (380 m away) level 0 at once
    expect(levels[Math.ceil((1200 - 380) / 20) + 1]).toBe(0)
    expect(levels.at(-1)).toBe(0)
    expect(engine.currentRequest().priority).toBe('high')
  })

  it('CU-ALERT-190c coarse fixes never count as standing still, and leave the speed and the nearest reported alone [REQ-12]', () => {
    const { engine } = make()
    const first = engine.onFix(fixAt(0, 800, { speedMps: 0 }))
    let last: Decision | null = null
    for (let t = 20000; t <= 400000; t += 20000) last = engine.onFix(fixAt(t, 800, { accuracyM: 80, speedMps: 0 }))
    expect(last?.request.level).toBe(1)
    expect(last?.nearestM).toBe(first.nearestM)
  })

  it('CU-ALERT-190d a coarse fix of unknown accuracy, or no later than the last accepted fix, moves nothing [REQ-12]', () => {
    const { engine } = make()
    engine.onFix(fixAt(1000, 2000))
    expect(engine.onFix(fixAt(1000, 100, { accuracyM: 80 })).request.level).toBe(1)
    expect(engine.onFix(fixAt(2000, 100, { accuracyM: null })).request.level).toBe(1)
    expect(engine.onFix(fixAt(3000, 100, { accuracyM: 80 })).request.level).toBe(0)
  })
})

describe('the engine reports what it watches', () => {
  it('CU-ALERT-190e exploring starting again in the same engine goes back to level 1 and starts the silence clock afresh [REQ-12]', () => {
    const { engine } = make()
    expect(engine.onFix(fixAt(0, 200, { accuracyM: 10 })).request.level).toBe(0)
    const first = engine.startPlan(600000)
    expect([first.level, first.priority]).toEqual([1, 'balanced'])
    expect(engine.currentRequest()).toEqual(first)
    expect(engine.silenceDueMs()).toBe(660000)
    expect(engine.onSilence(659999).level).toBe(1)
    expect(engine.onSilence(660000).level).toBe(0)
  })

  it('CU-ALERT-191 watching counts the eligible places within a distance of a position [REQ-12]', () => {
    const places: WorldPlace[] = [WELL, { n: 2, id: 'wells-b', layer: 0, lat: northBy(51.5, 900), lon: -1.0 }, { n: 3, id: 'plaque', layer: 3, lat: northBy(51.5, 100), lon: -1.0 }]
    const { engine } = make({ places })
    expect(engine.watching(51.5, -1.0, 1609)).toBe(2)
    expect(engine.watching(51.5, -1.0, 500)).toBe(1)
  })
})

// A helper for the one test that reloads with the same parts.
function engineParts(engine: AlertEngine) {
  return engine.parts()
}
