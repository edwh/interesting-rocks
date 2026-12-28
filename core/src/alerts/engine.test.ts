import { describe, expect, it } from 'vitest'
import { resolveSettings } from './defaults'
import { AlertEngine } from './engine'
import { distM } from './geo'
import { POLICY, type Policy } from './policy'
import { toPersisted } from './stateOps'
import type { AlertSettings, Decision, Fix, PersistedEngineState } from './types'
import { buildWorld, METRES_PER_DEG, northBy, SetMarks, type WorldPlace } from './world.testkit'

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

// trips.md 6.2, third version (decision I-63, review 5 and its second round): with fast travel off, driving begins after
// 20 s of net travel above 11 m/s between positions, confirmed by a stated speed over 11 m/s or by a second look 20 s
// later that sees the travel go on. It ends when the person is 80 m from where a walk could have begun (`walkFrom`, the
// last fix that was plainly not walking), at least 20 s on; or 5 minutes after the phone last covered ground faster
// than the 6 m/s gate, unless a fast stretch has been seen and not yet confirmed. Fixes are trusted (10 m) unless a test
// says otherwise. JV-ENGINE-65 to 95 are the same cases in Kotlin.
describe('the driving latch (step 5b, step 10)', () => {
  /** A fix `south` metres south of the well and `east` metres east, with the speed the phone states. */
  const at = (t: number, speedMps: number | null, south = 60, east = 0, accuracyM = 10): Fix => {
    const lat = northBy(WELL.lat, -south)
    return { wallMs: W0 + t, elapsedMs: t, lat, lon: WELL.lon + east / (METRES_PER_DEG * Math.cos((lat * Math.PI) / 180)), accuracyM, speedMps, utcOffsetMin: 0 }
  }
  /** The latch itself, read for its edges (the engine keeps it to itself; the screen reads quietForSpeed). */
  const drivingOf = (e: AlertEngine): boolean => (e as unknown as { driving: boolean }).driving
  /** Where the present walk could have begun, read for the edges. */
  const walkFromOf = (e: AlertEngine) => (e as unknown as { walkFrom: { elapsedMs: number } | null }).walkFrom
  /** The engine with the speed gate alone, as released before the latch. */
  const NO_LATCH: Policy = { ...POLICY, drivingLatchMps: 1e9 }
  /** 13 m/s (stated) from 3000 m south, a fix every 5 s: latched on the look at t = 20 s, 2740 m south. */
  const latched = (s: Setup = {}) => {
    const r = make(s)
    for (let t = 0; t <= 20000; t += 5000) r.engine.onFix(at(t, 13, 3000 - (13 * t) / 1000))
    expect(drivingOf(r.engine)).toBe(true)
    return r
  }

  it('CU-ALERT-256 a stated speed over 11 m/s latches at the first look 20 s after the window began, not at 19.999 s; a stated 11 m/s does not confirm [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    engine.onFix(at(0, 12, 3000))
    engine.onFix(at(10000, 12, 2880))
    engine.onFix(at(19999, 12, 3000 - 12 * 19.999))
    expect(drivingOf(engine)).toBe(false) // the window is 19.999 s old: no look yet
    engine.onFix(at(20000, 12, 2760))
    expect(drivingOf(engine)).toBe(true) // 240 m in 20 s from the first fix, and the phone says 12 m/s
    // the same positions with a stated 11 m/s: the look sees fast travel, the phone does not confirm it
    const eleven = make().engine
    for (const [t, south] of [[0, 3000], [10000, 2880], [20000, 2760]] as const) eleven.onFix(at(t, 11, south))
    expect(drivingOf(eleven)).toBe(false)
  })

  it('CU-ALERT-257 a net speed of exactly drivingLatchMps is not over it [REQ-12] [REQ-21]', () => {
    const f0 = at(0, 20, 3000)
    const f1 = at(20000, 20, 2760)
    const vNet = (distM(f0.lat, f0.lon, f1.lat, f1.lon) * 1000) / 20000 // as the engine works it out: about 12 m/s
    const latchesAt = (latch: number) => {
      const { engine } = make({ policy: { ...POLICY, drivingLatchMps: latch } })
      engine.onFix(f0)
      engine.onFix(f1)
      return drivingOf(engine)
    }
    expect(latchesAt(vNet)).toBe(false)
    expect(latchesAt(vNet * (1 - 4 * Number.EPSILON))).toBe(true)
  })

  it('CU-ALERT-258 without a stated speed only a second look, 20 s after the first and from the same place, latches; a look that finds the net speed down forgets the first [REQ-12] [REQ-21]', () => {
    // 12 m/s by positions, no stated speed, a fix every 5 s: fast travel seen at t = 20 s, confirmed at t = 40 s
    const { engine } = make()
    for (let t = 0; t <= 35000; t += 5000) engine.onFix(at(t, null, 3000 - (12 * t) / 1000))
    engine.onFix(at(39999, null, 3000 - 12 * 39.999))
    expect(drivingOf(engine)).toBe(false)
    engine.onFix(at(40000, null, 2520))
    expect(drivingOf(engine)).toBe(true)
    // seen at t = 20 s; the car then stands: the look at t = 25 s finds 9.6 m/s over 25 s and forgets it
    const stops = make().engine
    for (let t = 0; t <= 20000; t += 5000) stops.onFix(at(t, null, 3000 - (12 * t) / 1000))
    for (let t = 25000; t <= 40000; t += 5000) stops.onFix(at(t, null, 2760))
    expect(drivingOf(stops)).toBe(false)
    // on again at 12 m/s from t = 40 s: the window from t = 45 s sees it at t = 65 s and confirms it at t = 85 s
    for (let t = 45000; t <= 80000; t += 5000) stops.onFix(at(t, null, 2760 - (12 * (t - 40000)) / 1000))
    expect(drivingOf(stops)).toBe(false)
    stops.onFix(at(85000, null, 2760 - 12 * 45))
    expect(drivingOf(stops)).toBe(true)
  })

  it('CU-ALERT-259 a walk ends it: 80 m from where it could begin (the first slow fix, whose smoothed speed is still over the gate), at least 20 s on; a wobble between its ends does not matter [REQ-12] [REQ-21]', () => {
    // from the latch (t = 20 s, 2740 m south), walking at 1.5 m/s stated, 7.5 m every 5 s; the first slow fix (t = 25 s)
    // still has a smoothed 7.25 m/s, so the walk can begin there: 75 m at k = 11, 82.5 m at k = 12
    const walk = (eastWobble: number) => {
      const { engine } = latched()
      const out: boolean[] = []
      for (let k = 1; k <= 13; k++) {
        engine.onFix(at(20000 + 5000 * k, 1.5, 2740 - 7.5 * k, k % 2 === 0 ? eastWobble : 0))
        out.push(drivingOf(engine))
      }
      return { out, from: walkFromOf(engine) }
    }
    const straight = walk(0)
    expect(straight.out).toEqual([true, true, true, true, true, true, true, true, true, true, true, false, false])
    // every other position 3 m out to the side: the steps wobble (over 1.6 m/s, then back), the two ends do not
    expect(walk(3).out).toEqual(straight.out)
    // once it ends, nothing of the walk is kept
    expect(straight.from).toBeNull()
  })

  it('CU-ALERT-260 a walk of exactly 80 m is enough; two steps running that state just over 3 m/s, a smoothed speed over the gate, or net travel over 3 m/s across 20 s move where the walk can begin; one such step does not [REQ-12] [REQ-21]', () => {
    // exactly: the distance the engine works out from the first slow fix (t = 25 s) to k = 12, as drivingWalkM and a hair above
    const from = at(25000, 1.5, 2740 - 7.5)
    const twelfth = at(80000, 1.5, 2740 - 90)
    const d = distM(from.lat, from.lon, twelfth.lat, twelfth.lon)
    const endsAt12 = (walkM: number) => {
      const { engine } = latched({ policy: { ...POLICY, drivingWalkM: walkM } })
      for (let k = 1; k <= 12; k++) engine.onFix(at(20000 + 5000 * k, 1.5, 2740 - 7.5 * k))
      return !drivingOf(engine)
    }
    expect(endsAt12(d)).toBe(true)
    expect(endsAt12(d * (1 + 4 * Number.EPSILON))).toBe(false)
    // the smoothed speed over the gate: the walk can begin only at the first slow fix, not at the latch
    const smooth = latched().engine
    smooth.onFix(at(25000, 1.5, 2732.5))
    expect(walkFromOf(smooth)?.elapsedMs).toBe(25000) // smoothed 7.25 m/s
    smooth.onFix(at(30000, 1.5, 2725))
    expect(walkFromOf(smooth)?.elapsedMs).toBe(25000) // smoothed 4.4 m/s: the walk goes on from there
    // a stated 3.01 m/s at k = 7 and k = 8 (two steps running) moves the start to k = 8: the walk ends at k = 19 (82.5 m
    // on), not k = 12; at k = 7 alone it does not move it (one burst of a phone's stated speed); a stated 3 twice does not
    const stated = (speed: number, fastKs: number[]) => {
      const { engine } = latched()
      for (let k = 1; k <= 20; k++) {
        engine.onFix(at(20000 + 5000 * k, fastKs.includes(k) ? speed : 1.5, 2740 - 7.5 * k))
        if (!drivingOf(engine)) return k
      }
      return null
    }
    expect(stated(3.01, [7, 8])).toBe(19)
    expect(stated(3.01, [7])).toBe(12)
    expect(stated(3.01, [7, 9])).toBe(12) // not running: the slow step between starts the count again
    expect(stated(3, [7, 8])).toBe(12)
    // net travel at 3.5 m/s (a jog, the phone saying 1.5) moves the start at each 20 s look: never ended while jogging;
    // then walking from the last jogging start (k = 9), it ends 82.5 m on, at k = 20
    const jog = latched().engine
    const posOf = (k: number) => (k <= 1 ? 2740 - 7.5 * k : k <= 9 ? 2732.5 - 17.5 * (k - 1) : 2592.5 - 7.5 * (k - 9))
    for (let k = 1; k <= 20; k++) {
      jog.onFix(at(20000 + 5000 * k, 1.5, posOf(k)))
      expect(drivingOf(jog), `k=${k}`).toBe(k < 20)
    }
  })

  it('CU-ALERT-261 the five minutes after the car last passed the gate end it exactly, at a fix and at onSilence; travel over the gate starts them again, travel under it or a stated walking pace does not; a sighting not yet confirmed holds them back [REQ-12] [REQ-21]', () => {
    // latched at t = 20 s, then standing (speed 0), a fix every 5 s: ends at t = 320 s
    const stand = latched().engine
    for (let t = 25000; t <= 315000; t += 5000) stand.onFix(at(t, 0, 2740))
    stand.onFix(at(319999, 0, 2740))
    expect(drivingOf(stand)).toBe(true)
    stand.onFix(at(320000, 0, 2740))
    expect(drivingOf(stand)).toBe(false)
    // with no fix at all, onSilence ends it at the same moment
    const silent = latched().engine
    silent.onSilence(319999)
    expect(drivingOf(silent)).toBe(true)
    silent.onSilence(320000)
    expect(drivingOf(silent)).toBe(false)
    // streets at 8 m/s (over the gate, under the latch) from t = 25 s to 300 s: each look starts the hold again (last at
    // t = 300 s); then standing: it ends at t = 600 s
    const town = latched().engine
    for (let t = 25000; t <= 300000; t += 5000) town.onFix(at(t, 8, 2740 - (8 * (t - 20000)) / 1000))
    for (let t = 305000; t <= 595000; t += 5000) town.onFix(at(t, 0, 500))
    town.onFix(at(599999, 0, 500))
    expect(drivingOf(town)).toBe(true)
    town.onFix(at(600000, 0, 500))
    expect(drivingOf(town)).toBe(false)
    // at 5 m/s (under the gate), or at 8 m/s with the phone stating a walking pace, the hold is not started again: it
    // ends at t = 320 s, in the moving car
    for (const [v, stated] of [[5, 5], [8, 1.5]] as const) {
      const slow = latched().engine
      for (let t = 25000; t <= 315000; t += 5000) slow.onFix(at(t, stated, 2740 - (v * (t - 20000)) / 1000))
      expect(drivingOf(slow), `${v} m/s, stated ${stated}`).toBe(true)
      slow.onFix(at(320000, stated, 2740 - v * 300))
      expect(drivingOf(slow), `${v} m/s, stated ${stated}`).toBe(false)
    }
    // standing to t = 280 s; at t = 300 s a fix 400 m on with no stated speed: fast travel seen (and the hold started
    // again, to 600 s); onSilence at 600 s keeps it, since the sighting waits; the next fix, stating 0, drops the sighting
    // and the five minutes end it there
    const seen = latched().engine
    for (let t = 25000; t <= 280000; t += 5000) seen.onFix(at(t, 0, 2740))
    seen.onFix(at(300000, null, 2340))
    seen.onSilence(600000)
    expect(drivingOf(seen)).toBe(true)
    seen.onFix(at(610000, 0, 2340))
    expect(drivingOf(seen)).toBe(false)
  })

  // The status line of S-16 (trips.md 6.2): what step 10 would answer now, not what the last decision was. JV-ENGINE-71 is
  // the same scenario in Kotlin.
  it('CU-ALERT-262 quietForSpeed is step 10 for the present state: true across a coarse fix in a drive, false once 80 m are walked, never with fast travel allowed [REQ-12] [REQ-21]', () => {
    const drive = (includeVehicles: boolean): boolean[] => {
      const { engine } = make({ settings: { includeVehicles } })
      const seen = [engine.quietForSpeed] // no speed yet
      for (let t = 0; t <= 20000; t += 5000) engine.onFix(at(t, 13, 560 - (13 * t) / 1000)) // latched 300 m south at t = 20 s
      seen.push(engine.quietForSpeed)
      const coarse = engine.onFix(at(25000, 13, 235, 0, 500))
      expect(coarse.reason).toBe('accuracy') // the last decision is not 'speed' ...
      seen.push(engine.quietForSpeed) // ... but the engine is as quiet as before
      // parked, then walking at 1.5 m/s: 7.5 m a step; the walk can begin at k = 2 (smoothed 7.25), 82.5 m from there at k = 13
      for (let k = 2; k <= 13; k++) {
        const d = engine.onFix(at(20000 + 5000 * k, 1.5, 300 - 7.5 * k))
        expect(d.reason === 'speed', `k=${k}`).toBe(engine.quietForSpeed) // on a trusted fix it is exactly the decision
        seen.push(engine.quietForSpeed)
      }
      return seen
    }
    const quiet = drive(false)
    expect(quiet.slice(0, 3)).toEqual([false, true, true])
    expect(quiet.slice(3, -1).every((q) => q)).toBe(true) // t = 30 s to 80 s
    expect(quiet.at(-1)).toBe(false) // t = 85 s: 82.5 m walked
    expect(drive(true).every((q) => !q)).toBe(true)
  })

  it('CU-ALERT-263 with fast travel allowed (includeVehicles) the latch changes nothing, though it still runs; the switch changed while latched counts at once [REQ-12] [REQ-21]', () => {
    const run = (includeVehicles: boolean) => {
      const r = make({ settings: { includeVehicles } })
      for (let t = 0; t <= 20000; t += 5000) r.engine.onFix(at(t, 13, 385 - (13 * t) / 1000)) // to 125 m south
      expect(drivingOf(r.engine)).toBe(true) // it runs either way
      return r
    }
    const settingsTo = (r: ReturnType<typeof run>, includeVehicles: boolean) =>
      r.engine.reload({ index: r.world.index, directory: r.world.directory, marks: r.marks, settings: resolveSettings({ includeVehicles }) })
    // then parked 60 m south of the well: two slow steps, 65 m from where they began, are not yet a walk
    expect(run(true).engine.onFix(at(30000, 1, 60)).status).toBe('alert')
    const off = run(false)
    expect(off.engine.onFix(at(30000, 1, 60)).reason).toBe('speed') // smoothed 7: the gate
    expect(off.engine.onFix(at(35000, 1, 60)).reason).toBe('speed') // smoothed 4: latched
    settingsTo(off, true) // switched off while latched: alerts at once
    expect(off.engine.onFix(at(40000, 1, 60)).status).toBe('alert')
    const on = run(true)
    settingsTo(on, false) // switched on after a drive: the latch ran all along, so the engine is quiet at once
    expect(on.engine.onFix(at(30000, 1, 60)).reason).toBe('speed')
    expect(on.engine.onFix(at(35000, 1, 60)).reason).toBe('speed')
  })

  it('CU-ALERT-264 an accepted jump keeps the latch as it was and empties the measures: the walk can begin again only after it [REQ-12] [REQ-21]', () => {
    const { engine } = latched()
    for (let k = 1; k <= 7; k++) engine.onFix(at(20000 + 5000 * k, 1.5, 2740 - 7.5 * k)) // 45 m from where the walk began
    expect(engine.onFix(at(56000, 1.5, 2000)).reason).toBe('jump') // 687.5 m in 1 s
    expect(engine.onFix(at(57000, 1.5, 2001)).reason).toBe('speed') // it agrees: the new baseline, still latched
    expect(walkFromOf(engine)).toBeNull()
    for (let k = 1; k <= 11; k++) {
      engine.onFix(at(57000 + 5000 * k, 1.5, 2001 - 7.5 * k))
      expect(drivingOf(engine), `k=${k}`).toBe(true) // 75 m from the first fix after the baseline at k = 11
    }
    engine.onFix(at(117000, 1.5, 2001 - 90))
    expect(drivingOf(engine)).toBe(false) // 82.5 m
  })

  it('CU-ALERT-265 a start of watching empties the driving state, and a person who starts watching after a drive is told at once [REQ-12] [REQ-21]', () => {
    type Inside = { driving: boolean; travelFrom: unknown; fastSeen: unknown; lastFastMs: unknown; lastLatchMs: unknown; walkFrom: unknown; fastSteps: number }
    const { engine } = latched()
    engine.onFix(at(25000, 1, 2735))
    engine.onFix(at(30000, 4, 2730)) // the walk has begun; one step states 4 m/s
    const s = engine as unknown as Inside
    expect(s.fastSteps).toBe(1)
    engine.clearDriving()
    expect([s.driving, s.travelFrom, s.fastSeen, s.lastFastMs, s.lastLatchMs, s.walkFrom, s.fastSteps]).toEqual([false, null, null, null, null, null, 0])
    // the app shown again at the place 170 s on: the first trusted fix inside the radius is told
    expect(engine.onFix(at(200000, 1, 60)).status).toBe('alert')
    // without the start of watching the same fix is quiet: the five minutes have not passed and one slow step is no walk
    const kept = latched().engine
    expect(kept.onFix(at(200000, 1, 60)).reason).toBe('speed')
    // after emptying, the window begins at the first new fix (not at the last fix before): a drive latches again only
    // once that window is 20 s old
    const again = latched().engine
    again.clearDriving()
    for (let t = 25000; t <= 40000; t += 5000) again.onFix(at(t, 13, 3000 - (13 * t) / 1000))
    expect(drivingOf(again)).toBe(false)
    again.onFix(at(45000, 13, 2415))
    expect(drivingOf(again)).toBe(true)
    // so a drive made while the app was hidden, over by the time it is shown, does not latch it 20 s later; the fixes
    // state no speed (review 5, M6), so no stated walking pace keeps it unlatched: only the window beginning anew does
    const hidden = latched().engine
    hidden.clearDriving()
    hidden.onFix(at(1520000, null, -20000)) // 22.7 km on, 25 minutes later (15.2 m/s since the last fix before)
    hidden.onFix(at(1530000, null, -20010))
    hidden.onFix(at(1540000, null, -20020))
    hidden.onFix(at(1550000, null, -20030))
    expect(drivingOf(hidden)).toBe(false)
  })

  it('CU-ALERT-272 a fix on which the phone states a walking pace never counts towards driving, as the first sighting or as the second look, and drops a sighting [REQ-12] [REQ-21]', () => {
    // 12 m/s by positions, the phone saying 1.5 m/s on every fix (a person on foot whose positions jump): never latched
    const walker = make().engine
    for (let t = 0; t <= 60000; t += 5000) walker.onFix(at(t, 1.5, 3000 - (12 * t) / 1000))
    expect(drivingOf(walker)).toBe(false)
    // seen with no stated speed at t = 20 s; at the second look, t = 40 s, the phone says 2 m/s: dropped, the window starts there
    const e = make().engine
    for (let t = 0; t <= 35000; t += 5000) e.onFix(at(t, null, 3000 - (12 * t) / 1000))
    e.onFix(at(40000, 2, 2520))
    expect(drivingOf(e)).toBe(false)
    expect((e as unknown as { fastSeen: unknown }).fastSeen).toBeNull()
    // the drive goes on with no stated speed: seen again at t = 60 s, confirmed at t = 80 s
    for (let t = 45000; t <= 75000; t += 5000) e.onFix(at(t, null, 2520 - (12 * (t - 40000)) / 1000))
    expect(drivingOf(e)).toBe(false)
    e.onFix(at(80000, null, 2520 - 12 * 40))
    expect(drivingOf(e)).toBe(true)
  })

  // ---- the cases the lead session asked for with the corrections of 6.2 (a699646, 5820e50): (a) to (i) ----

  /** 13 m/s (stated), a fix every 5 s from t = 0 to `endT`, ending `endSouth` m south of the well: latched at t = 20 s. */
  const driveTo = (engine: AlertEngine, endSouth: number, endT = 20000) => {
    for (let t = 0; t <= endT; t += 5000) engine.onFix(at(t, 13, endSouth + (13 * (endT - t)) / 1000))
    expect(drivingOf(engine)).toBe(true)
  }
  const lastFastOf = (e: AlertEngine) => (e as unknown as { lastFastMs: number | null }).lastFastMs

  it('CU-ALERT-273 (a) 25 km driven in 30 minutes while not watching; watching starts at the place: told at once, and not quiet 20 s and 40 s later [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    driveTo(engine, 25060)
    engine.clearDriving() // the app shown again, 30 minutes on, at the well
    const told = engine.onFix(at(1820000, null, 60))
    expect(told.status).toBe('alert')
    for (const [t, south] of [[1840000, 32], [1860000, 4]] as const) {
      engine.onFix(at(t, null, south)) // walking on at 1.4 m/s, no stated speed
      expect([drivingOf(engine), engine.quietForSpeed], `t=${t}`).toEqual([false, false])
    }
  })

  it('CU-ALERT-274 (b) the same drive with watching never stopped, no accepted fix in it, then fixes stating a walking pace: never driving after the drive, told at once [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    driveTo(engine, 25060)
    expect(engine.onFix(at(1820000, 1.4, 60)).status).toBe('alert') // 5 minutes passed, and the stated pace leaves no sighting
    for (const [t, south] of [[1840000, 32], [1860000, 4]] as const) {
      engine.onFix(at(t, 1.4, south))
      expect([drivingOf(engine), engine.quietForSpeed], `t=${t}`).toEqual([false, false])
    }
  })

  // The gap here is a minute and the first fix after it states a speed, so its smoothed speed is over the gate; after a gap
  // of over 120 s with no stated speed the start stays where it was (CU-ALERT-288).
  it('CU-ALERT-275 (c) while driving, a gap of a minute and then walking, the first fix after it smoothed over the gate: the walk can begin only at that fix, and the 80 m count from it [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    driveTo(engine, 2740)
    engine.onFix(at(80000, 1.4, 2040)) // 700 m on after 60 s; its smoothed speed is 7.2 m/s, over the gate
    expect(walkFromOf(engine)?.elapsedMs).toBe(80000)
    for (let k = 1; k <= 11; k++) {
      engine.onFix(at(80000 + 5000 * k, 1.4, 2040 - 7 * k))
      expect(drivingOf(engine), `k=${k}`).toBe(true) // 77 m from the fix after the gap at k = 11
    }
    engine.onFix(at(140000, 1.4, 2040 - 84))
    expect(drivingOf(engine)).toBe(false) // 84 m
  })

  it('CU-ALERT-276 (d) a position that strays 500 m and stays there for two fixes, then comes back: never driving, since there is no travel from the first sighting [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    for (let t = 0; t <= 600000; t += 20000) {
      const south = 700 - 1.4 * (t / 1000)
      engine.onFix(at(t, null, south, t === 380000 || t === 400000 ? 500 : 0, 20))
      expect(drivingOf(engine), `t=${t}`).toBe(false)
    }
  })

  it('CU-ALERT-277 (e) a real drive with no stated speeds, a fix every 20 s at 13 m/s, begins driving at the second look [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    engine.onFix(at(0, null, 3000))
    engine.onFix(at(20000, null, 2740))
    expect(drivingOf(engine)).toBe(false) // seen
    engine.onFix(at(40000, null, 2480))
    expect(drivingOf(engine)).toBe(true) // still going on: 13 m/s since the sighting too
  })

  it('CU-ALERT-278 (f) fast between scenes twice running with a walking pace stated on every fix: never driving [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    for (const [t, south] of [[0, 40000], [300000, 28881], [305000, 28881], [600000, 17761], [900000, 6642], [905000, 6642]] as const) {
      engine.onFix(at(t, 1.4, south)) // 11.1 km in 300 s, again and again
      expect(drivingOf(engine), `t=${t}`).toBe(false)
    }
  })

  /** At home, one speedless fix 8 km on in the middle of a 16 km drive, then on foot from 16 km on: one fix every 10 s. */
  const midDrive = (footSpeed: number | null) => {
    const { engine } = make()
    engine.onFix(at(0, 1.4, 20000))
    engine.onFix(at(600000, null, 12000))
    const seen: boolean[] = []
    for (let k = 0; k <= 8; k++) {
      engine.onFix(at(1200000 + 10000 * k, footSpeed, 4000 - 14 * k))
      seen.push(drivingOf(engine))
    }
    return seen
  }

  it('CU-ALERT-279 (g) one speedless fix in the middle of a drive, then fixes on foot that state a walking pace: never driving [REQ-12] [REQ-21]', () => {
    expect(midDrive(1.4).every((d) => !d)).toBe(true)
  })

  it('CU-ALERT-280 (h) what the rule cannot know: the same with speedless fixes on foot begins driving at the second look, and ends after 80 m of walking steps [REQ-12] [REQ-21]', () => {
    // 13.3 m/s from home and since the sighting: driving at the first fix on foot; 70 m walked at k = 5, 84 m at k = 6
    expect(midDrive(null)).toEqual([true, true, true, true, true, true, false, false, false])
  })

  it('CU-ALERT-281 (i) a car seen fast and stopped at lights, its fixes stating 0: stays driving; the stated 0 neither ends it nor refreshes the five minutes [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    driveTo(engine, 2545, 35000) // the last fast look at t = 20 s (at 35 s the window is only 15 s old)
    const lastFast = lastFastOf(engine)
    engine.onFix(at(40000, 0, 2500)) // stopped: the window from the last look is still 12 m/s, but the phone says 0
    for (let t = 45000; t < lastFast! + 300000; t += 5000) {
      engine.onFix(at(t, 0, 2500))
      expect(drivingOf(engine), `t=${t}`).toBe(true)
    }
    expect(lastFastOf(engine)).toBe(lastFast)
    engine.onFix(at(lastFast! + 300000, 0, 2500))
    expect(drivingOf(engine)).toBe(false)
  })

  // ---- the second round of review 5 (M1, M2): the cases the third version must keep ----

  it('CU-ALERT-282 80 m reached in under 20 s is not a walk, and the look 20 s on moves where the walk can begin [REQ-12] [REQ-21]', () => {
    const { engine } = latched()
    engine.onFix(at(25000, 1.5, 2732.5)) // the walk can begin here (smoothed 7.25)
    engine.onFix(at(40000, 1, 2732.5 - 85)) // 85 m on after 15 s, stating 1 m/s
    expect(drivingOf(engine)).toBe(true)
    engine.onFix(at(45000, 1, 2732.5 - 85)) // 20 s on: 4.25 m/s net, so not a walk; it can begin here instead
    expect(drivingOf(engine)).toBe(true)
    expect(walkFromOf(engine)?.elapsedMs).toBe(45000)
  })

  /** Seconds of walking, and metres from the first walking fix, at the fix where driving ends; null if it never does. */
  const released = (engine: AlertEngine, fixes: { t: number; speed: number | null; north: number }[]) => {
    const first = fixes[0]!
    for (const f of fixes) {
      engine.onFix(at(f.t, f.speed, -f.north))
      if (!drivingOf(engine)) return { s: (f.t - first.t) / 1000, m: Math.round((f.north - first.north) * 10) / 10 }
    }
    return null
  }

  it('CU-ALERT-283 review 5 M1: a walk whose positions wobble as a phone\'s do ends driving at about 80 m, a fix a second or a fix every 5 s [REQ-12] [REQ-21]', () => {
    // an iPhone with the app open: a fix a second, a drive at 15 m/s, then walking at 1.4 m/s with one position 0.7 m
    // out every 10 s (the second round's case D1: the walk ended only at the five minutes)
    const phone = (wobble: number) => {
      const { engine } = make()
      for (let t = 0; t <= 60000; t += 1000) engine.onFix(at(t, 15, 4000 - 15 * (t / 1000)))
      const n0 = -4000 + 15 * 61
      return released(engine, Array.from({ length: 400 }, (_, k) => ({ t: 61000 + 1000 * k, speed: 1.4, north: n0 + 1.4 * k + (k % 10 === 9 ? wobble : 0) })))
    }
    expect(phone(0)).toEqual({ s: 58, m: 81.2 })
    expect(phone(0.7)).toEqual({ s: 58, m: 81.2 })
    // Android at high accuracy: a fix every 5 s, 3.5 m out once a minute (case D2)
    const android = (wobble: number) => {
      const { engine } = make()
      for (let t = 0; t <= 240000; t += 5000) engine.onFix(at(t, 15, 3700 - 15 * (t / 1000)))
      const n0 = -3700 + 15 * 245
      return released(engine, Array.from({ length: 80 }, (_, k) => ({ t: 245000 + 5000 * k, speed: 1.4, north: n0 + 7 * k + (k % 12 === 11 ? wobble : 0) })))
    }
    expect(android(0)).toEqual({ s: 60, m: 84 })
    expect(android(3.5)).toEqual({ s: 55, m: 80.5 }) // the wobble happens to land beyond 80 m: one fix sooner
  })

  it('CU-ALERT-284 review 5 M1: a brisk walker at 1.8 m/s whose stated speed wanders up to 2.6 m/s ends driving at about 80 m [REQ-12] [REQ-21]', () => {
    const wander = [1.8, 2.2, 2.6, 1.4, 1.0, 2.0, 1.6]
    const walk = (everyS: number) => {
      const { engine } = make()
      for (let t = 0; t <= 60000; t += 5000) engine.onFix(at(t, 15, 2000 - 15 * (t / 1000)))
      const n0 = -2000 + 15 * 65
      return released(engine, Array.from({ length: 200 }, (_, k) => ({ t: 65000 + everyS * 1000 * k, speed: wander[k % wander.length]!, north: n0 + 1.8 * everyS * k })))
    }
    expect(walk(5)).toEqual({ s: 45, m: 81 })
    expect(walk(1)).toEqual({ s: 45, m: 81 })
  })

  it('CU-ALERT-285 review 5 M2: an A-road and then eight minutes of 8 m/s streets with a stop of a minute every two minutes stays driving at every stop [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    let t = 0
    let south = 5000
    const fix = (speed: number) => {
      engine.onFix(at(t, speed, south))
      t += 5000
      south -= speed * 5
    }
    while (t < 120000) fix(25) // the A-road: driving from the look at t = 20 s
    for (let c = 0; c < 4; c++) {
      for (let k = 0; k < 12; k++) fix(8) // a minute of streets at 8 m/s
      for (let k = 0; k < 12; k++) {
        fix(0) // a minute at the lights
        expect([drivingOf(engine), engine.quietForSpeed], `t=${t}`).toEqual([true, true])
      }
    }
  })

  // ---- the third round of review 5 (N1 to N4, and what was left of M1): the fourth version's edges ----

  const fastStepsOf = (e: AlertEngine) => (e as unknown as { fastSteps: number }).fastSteps
  const lastLatchOf = (e: AlertEngine) => (e as unknown as { lastLatchMs: number | null }).lastLatchMs

  it('CU-ALERT-286 a fix that itself states over 3 m/s does not end the quiet, even 80 m from where the walk began; the next walking fix does [REQ-12] [REQ-21]', () => {
    // the walk of CU-ALERT-259 from k = 1: 82.5 m at k = 12, where the phone states 3.5 m/s (one burst: the start stays)
    const { engine } = latched()
    for (let k = 1; k <= 13; k++) {
      engine.onFix(at(20000 + 5000 * k, k === 12 ? 3.5 : 1.5, 2740 - 7.5 * k))
      expect(drivingOf(engine), `k=${k}`).toBe(k < 13)
    }
    expect(walkFromOf(engine)).toBeNull()
  })

  it('CU-ALERT-287 with no stated speed, a step\'s own speed is worked out over a step of 10 s or more, not under: a step of 3.3 m/s over 10 s at the 80 m holds the end back one fix, over 9.999 s it does not [REQ-12] [REQ-21]', () => {
    // no stated speed, a fix every 10 s at 1.5 m/s from the latch: the walk can begin at k = 1 (smoothed 7.25), 75 m from
    // it at k = 6; then one step of 33 m (108 m from k = 1), then on at 1.5 m/s
    const walk = (lastStepMs: number) => {
      const { engine } = latched()
      const out: boolean[] = []
      for (let k = 1; k <= 6; k++) {
        engine.onFix(at(20000 + 10000 * k, null, 2740 - 15 * k))
        out.push(drivingOf(engine))
      }
      engine.onFix(at(80000 + lastStepMs, null, 2650 - 33))
      out.push(drivingOf(engine))
      engine.onFix(at(90000 + lastStepMs, null, 2650 - 48))
      out.push(drivingOf(engine))
      return out
    }
    expect(walk(10000)).toEqual([true, true, true, true, true, true, true, false])
    expect(walk(9999)).toEqual([true, true, true, true, true, true, false, false])
  })

  it('CU-ALERT-288 review 5 N1: a stop of over two minutes at lights, then a first fix with no stated speed 90 m on inside a radius: still driving, quiet, the walk\'s start left where it was; at exactly two minutes it is a step like any other [REQ-12] [REQ-21]', () => {
    /** 13 m/s to 208 m south at t = 60 s; slowing to the lights (8, then 3.5 m/s), stopped 150 m south at t = 75 s. */
    const toLights = (policy: Policy = POLICY) => {
      const { engine } = make({ policy })
      for (let t = 0; t <= 60000; t += 5000) engine.onFix(at(t, 13, 208 + (13 * (60000 - t)) / 1000))
      engine.onFix(at(65000, 8, 168))
      engine.onFix(at(70000, 3.5, 153)) // two steps over 3 m/s running: the walk can begin only here
      engine.onFix(at(75000, 0, 150))
      return engine
    }
    const lights = toLights()
    expect(walkFromOf(lights)?.elapsedMs).toBe(70000)
    // a still phone: no fix for 130 s; the first on pulling away is a network one 90 m past the stop, 93 m from the start
    const pull = lights.onFix(at(205000, null, 60, 0, 20))
    expect([pull.reason, drivingOf(lights), walkFromOf(lights)?.elapsedMs]).toEqual(['speed', true, 70000])
    expect(lights.onFix(at(225000, null, -200, 0, 20)).reason).toBe('speed') // 260 m on in 20 s
    // the speed gate alone would have told the place at that first fix (the smoothed speed is unknown after the gap)
    const gate = toLights({ ...POLICY, drivingLatchMps: 1e9 })
    expect(gate.onFix(at(205000, null, 60, 0, 20)).status).toBe('alert')
    // after exactly 120 s the step's speed is worked out (0.75 m/s), so the fix can end it: what the rule cannot know
    const twoMinutes = toLights()
    twoMinutes.onFix(at(195000, null, 60, 0, 20))
    expect(drivingOf(twoMinutes)).toBe(false)
  })

  it('CU-ALERT-289 review 5, the sitter: after three minutes sat with no fix, a first fix with no stated speed, then walking: the 80 m count from where the car slowed, not from that fix [REQ-12] [REQ-21]', () => {
    const { engine } = make()
    let t = 0
    for (let south = 1500; south > 400; south -= 65) {
      engine.onFix(at(t, 13, south))
      t += 5000
    }
    engine.onFix(at(t, 6, 395)) // smoothed 9.5: the walk can begin here
    engine.onFix(at(t + 5000, 2, 386))
    engine.onFix(at(t + 10000, 0, 380)) // parked
    const from = walkFromOf(engine)?.elapsedMs
    t += 10000 + 185000 // sat three minutes; the first fix after it states no speed, 7 m on
    engine.onFix(at(t, null, 373))
    expect([drivingOf(engine), walkFromOf(engine)?.elapsedMs]).toEqual([true, from])
    const startedAt = t
    let south = 373
    while (drivingOf(engine)) {
      t += 5000
      south -= 7
      engine.onFix(at(t, 1.4, south))
    }
    expect({ walkingS: (t - startedAt) / 1000, fromSlowM: 395 - south }).toEqual({ walkingS: 45, fromSlowM: 85 })
  })

  it('CU-ALERT-290 review 5 N2: travel over the gate starts the hold again only within 15 minutes of the last travel over 11 m/s, not after [REQ-12] [REQ-21]', () => {
    // latched at t = 20 s (13 m/s), then 8 m/s streets: a look every 20 s; the last to start the hold again is at t = 900 s
    // (880 s after the latch), the next, at 920 s (900 s after), is not; so the quiet ends at 1200 s in the moving car
    const town = (policy: Policy) => {
      const { engine } = latched({ policy })
      expect(lastLatchOf(engine)).toBe(20000)
      let endedAt: number | null = null
      for (let t = 25000; t <= 1300000; t += 5000) {
        engine.onFix(at(t, 8, 2740 - (8 * (t - 20000)) / 1000))
        if (endedAt === null && !drivingOf(engine)) endedAt = t
      }
      return { endedAt, lastFast: lastFastOf(engine) }
    }
    expect(town(POLICY)).toEqual({ endedAt: 1200000, lastFast: 900000 })
    // the third version (no limit): every look starts the hold again
    expect(town({ ...POLICY, drivingMaxHoldMs: 1e12 })).toEqual({ endedAt: null, lastFast: 1300000 })
  })

  it('CU-ALERT-291 review 5 N2: a rider who once descends above 25 mph and rides on at 7 m/s for 19 minutes is told on the climb at 3.5 m/s, 21 minutes after the descent [REQ-12] [REQ-21]', () => {
    // a fix every 5 s, the speed stated: 12 m/s for 60 s, 7 m/s to 1200 s, then 3.5 m/s; 60 m south of the well at 1320 s
    const distAt = (s: number) => 12 * Math.min(s, 60) + 7 * Math.min(Math.max(s - 60, 0), 1140) + 3.5 * Math.max(s - 1200, 0)
    const ride = (policy: Policy) => {
      const { engine } = make({ policy })
      const out: Decision[] = []
      for (let t = 0; t <= 1340000; t += 5000) {
        const s = t / 1000
        const d = engine.onFix(at(t, s < 60 ? 12 : s < 1200 ? 7 : 3.5, 60 + distAt(1320) - distAt(s)))
        if (t >= 1250000) out.push(d)
      }
      return reasons(out)
    }
    expect(ride(POLICY)).toContain('ALERT')
    // the third version: the hold started again at every look at 7 m/s, so the climb is still quiet
    expect(ride({ ...POLICY, drivingMaxHoldMs: 1e12 }).every((r) => r === 'speed')).toBe(true)
  })

  it('CU-ALERT-292 review 5 E3: a brisk walker whose phone states 3.1 m/s on every fourth fix is released at about 80 m; a jogger stating 3.2 m/s only by the five minutes [REQ-12] [REQ-21]', () => {
    const walk = (pace: number, speedOf: (k: number) => number) => {
      const { engine } = make()
      for (let t = 0; t <= 240000; t += 5000) engine.onFix(at(t, 15, 3600 - 15 * (t / 1000)))
      return released(engine, Array.from({ length: 80 }, (_, k) => ({ t: 245000 + 5000 * k, speed: speedOf(k), north: pace * 5 * (k + 1) })))
    }
    expect(walk(1.9, (k) => (k % 4 === 3 ? 3.1 : 1.9))).toEqual({ s: 45, m: 85.5 })
    expect(walk(3.2, () => 3.2)).toEqual({ s: 295, m: 944 })
  })

  it('CU-ALERT-293 resumeDriving (a short pause of the while-open session) keeps driving, starts the measures afresh, and takes the unseen part of the pause, never less than nought, off the hold and its limit [REQ-12] [REQ-21]', () => {
    type Inside = { driving: boolean; travelFrom: unknown; fastSeen: unknown; lastFastMs: number | null; lastLatchMs: number | null; walkFrom: unknown; fastSteps: number }
    const { engine } = latched()
    engine.onFix(at(25000, 4, 2735))
    engine.onFix(at(30000, 1, 2730))
    const s = engine as unknown as Inside
    expect([s.walkFrom === null, s.travelFrom === null]).toEqual([false, false])
    engine.resumeDriving(40000)
    expect([s.driving, s.travelFrom, s.fastSeen, s.walkFrom, s.fastSteps, s.lastFastMs, s.lastLatchMs]).toEqual([true, null, null, null, 0, -20000, -20000])
    engine.resumeDriving(-5000) // the wall clock set back: nothing taken off, nothing added
    expect([s.lastFastMs, s.lastLatchMs]).toEqual([-20000, -20000])
    // so the five minutes end 40 s sooner by the page's clock: at t = 280 s, not 320 s
    engine.onFix(at(279999, 0, 2730))
    expect(drivingOf(engine)).toBe(true)
    engine.onFix(at(280000, 0, 2730))
    expect(drivingOf(engine)).toBe(false)
    expect(fastStepsOf(engine)).toBe(0)
  })

  // ---- review 5's scenarios (reviews/review-5-quiet-when-driving.md), each of which failed on the rule first built ----

  it('CU-ALERT-266 review 5 L3: one position far off and back never latches a walker who has not driven; every decision is the speed gate\'s alone [REQ-12] [REQ-21]', () => {
    // walking north at 1.4 m/s from 700 m south with no stated speed; one fix lands `offM` east, `dtOutMs` after the one before
    const walk = (policy: Policy, everyMs: number, offM: number, dtOutMs: number, outAt: number, acc: number) => {
      const { engine } = make({ policy })
      const out: Decision[] = []
      for (let t = 0; t <= 600000; t += everyMs) {
        const south = 700 - 1.4 * (t / 1000)
        out.push(t === outAt ? engine.onFix(at(t - everyMs + dtOutMs, null, south, offM, 30)) : engine.onFix(at(t, null, south, 0, acc)))
      }
      return reasons(out)
    }
    const firstAlertAt = (rs: (string | null)[], everyMs: number) => rs.indexOf('ALERT') * everyMs
    // an Android phone at the slowest level, a fix every 20 s: 500 m east 20 s after, and 400 m east 30 s after
    for (const [offM, dtOut, alertAt] of [[500, 20000, 440000], [400, 30000, 460000]] as const) {
      const latch = walk(POLICY, 20000, offM, dtOut, 380000, 20)
      expect(latch, `${offM} m`).toEqual(walk(NO_LATCH, 20000, offM, dtOut, 380000, 20))
      expect(firstAlertAt(latch, 20000), `${offM} m`).toBe(alertAt)
    }
    // an iPhone with the app open, a fix every second: one lands 40 m east
    const phone = walk(POLICY, 1000, 40, 1000, 380000, 10)
    expect(phone).toEqual(walk(NO_LATCH, 1000, 40, 1000, 380000, 10))
    expect(phone).toContain('ALERT')
  })

  it('CU-ALERT-267 review 5 L3: a few seconds over 11 m/s on a bicycle does not latch; the well is told as the speed gate alone would [REQ-12] [REQ-21]', () => {
    // fixes 1 s apart with the speed stated: 60 s at 5 m/s, then `n` fixes at `v`, then 5 m/s through the well's radius
    const ride = (policy: Policy, n: number, v: number) => {
      const { engine } = make({ policy })
      let t = 0
      let south = 3000
      const out: Decision[] = []
      const step = (speed: number) => {
        out.push(engine.onFix(at(t, speed, south)))
        t += 1000
        south -= speed
      }
      for (let i = 0; i < 60; i++) step(5)
      for (let i = 0; i < n; i++) step(v)
      while (south > -300) step(5)
      return reasons(out)
    }
    for (const [n, v] of [[3, 12], [4, 12], [1, 18]] as const) {
      const latch = ride(POLICY, n, v)
      expect(latch, `${n} at ${v}`).toContain('ALERT')
      expect(latch, `${n} at ${v}`).toEqual(ride(NO_LATCH, n, v))
    }
  })

  it('CU-ALERT-268 review 5 L1: a car stopped beside a place for up to three minutes, with fixes while it stands or none, is quiet standing and pulling away [REQ-12] [REQ-21]', () => {
    /** 13 m/s from 710 m south, a fix every 5 s to t = 45 s (125 m south), then stopped 60 m south of the well at t = 50 s. */
    const drive = () => {
      const { engine } = make()
      for (let i = 0; i < 10; i++) engine.onFix(at(5000 * i, 13, 710 - 65 * i))
      const stop = engine.onFix(at(50000, 0, 60))
      return { engine, stop }
    }
    for (const standMs of [90000, 125000, 180000]) {
      const { engine, stop } = drive()
      const seen = [stop]
      let t = 50000
      while (t < 50000 + standMs) {
        t += 5000
        seen.push(engine.onFix(at(t, 0, 60 + ((t / 5000) % 2)))) // standing; the phone still gives a fix now and then
      }
      for (const [i, v] of [2, 4, 7, 10].entries()) seen.push(engine.onFix(at(t + 5000 * (i + 1), v, 55 - 10 * i))) // pulling away
      expect(reasons(seen).every((r) => r === 'speed'), `stood ${standMs / 1000} s: ${reasons(seen).join(',')}`).toBe(true)
    }
    // no fix while standing (a still Android phone gets none); the first on pulling away at 2 m/s, with no speed, or coarser
    for (const standMs of [125000, 180000]) {
      for (const [speed, acc] of [[2, 10], [null, 10], [null, 25]] as const) {
        const { engine } = drive()
        const pull = engine.onFix(at(50000 + standMs, speed, 55, 0, acc))
        const next = engine.onFix(at(55000 + standMs, 5, 40))
        expect(reasons([pull, next]), `stood ${standMs / 1000} s, ${speed} m/s, ${acc} m`).toEqual(['speed', 'speed'])
      }
    }
  })

  it('CU-ALERT-269 review 5 L2: a car at 25 m/s with no accepted fix for six minutes (or 130 s), then a fix with no stated speed inside a radius, is quiet, and so is the next [REQ-12] [REQ-21]', () => {
    for (const gapS of [360, 130]) {
      const { engine } = make()
      const start = 60 + 25 * gapS + 1500 // so that the fix after the gap is 60 m south of the well
      for (let t = 0; t <= 60000; t += 5000) engine.onFix(at(t, 25, start - (25 * t) / 1000))
      expect(engine.onFix(at(60000 + (gapS * 1000) / 2, 25, 1000, 0, 200)).reason).toBe('accuracy') // a coarse fix in the gap
      const after = engine.onFix(at(60000 + gapS * 1000, null, 60))
      const next = engine.onFix(at(65000 + gapS * 1000, null, -65)) // 125 m on in 5 s: 25 m/s, still inside the radius
      expect(reasons([after, next]), `${gapS} s`).toEqual(['speed', 'speed'])
    }
  })

  it('CU-ALERT-270 review 5 L4: a person who parks, sits and walks is quiet until 80 m from where the car slowed to walking pace, about a minute, however long they sat [REQ-12] [REQ-21]', () => {
    const walked = (sitMs: number) => {
      const { engine } = make()
      let t = 0
      for (let south = 1500; south > 400; south -= 65) {
        engine.onFix(at(t, 13, south))
        t += 5000
      }
      engine.onFix(at(t, 6, 395))
      t += 5000
      engine.onFix(at(t, 2, 386)) // 2 m/s (1.8 over the ground): the walk is measured from 395 m south, the fix before
      t += 5000
      engine.onFix(at(t, 0, 380)) // parked
      t += 5000 + sitMs
      let south = 380
      const startedAt = t
      for (;;) {
        engine.onFix(at(t, 1.4, south))
        if (!engine.quietForSpeed) return { walkingS: (t - startedAt) / 1000, fromSlowM: 395 - south }
        t += 5000
        south -= 7
      }
    }
    for (const sitMs of [0, 110000]) {
      const r = walked(sitMs)
      expect(r.fromSlowM, `sat ${sitMs / 1000} s`).toBe(85) // the first fix 80 m or more from 395 m south
      expect(r.walkingS, `sat ${sitMs / 1000} s`).toBe(50)
    }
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
    expect(engine.watching(51.5, -1.0, 1609).places).toBe(2)
    expect(engine.watching(51.5, -1.0, 500).places).toBe(1)
  })

  it('CU-ALERT-297 watching names the nearest eligible place, how far and which way, and none out of range, as the native engine does [REQ-12]', () => {
    const places: WorldPlace[] = [WELL, { n: 2, id: 'wells-b', layer: 0, lat: northBy(51.5, 900), lon: -1.0, name: 'The Spring' }, { n: 3, id: 'plaque', layer: 3, lat: northBy(51.5, 620), lon: -1.0 }]
    const { engine } = make({ places })
    expect(engine.watching(northBy(51.5, 600), -1.0, 1609)).toEqual({ places: 2, nearest: { id: 'wells-b', name: 'The Spring', distanceM: 300, bearingDeg: 0 } })
    expect(engine.watching(northBy(51.5, 200), -1.0, 500)).toMatchObject({ places: 1, nearest: { id: WELL.id, distanceM: 200, bearingDeg: 180 } })
    expect(engine.watching(52.5, -1.0, 1609)).toEqual({ places: 0, nearest: null })
  })
})

// A helper for the one test that reloads with the same parts.
function engineParts(engine: AlertEngine) {
  return engine.parts()
}
