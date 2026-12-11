import { describe, expect, it } from 'vitest'
import { resolveSettings } from './defaults'
import { POLICY } from './policy'
import type { Buzzer, Clock, PositionSource, RawFix, StateStore } from './ports'
import { WhileOpenSession } from './session'
import { applyOps, emptyState, fromPersisted, toPersisted } from './stateOps'
import type { AlertModel, AlertSettings, PersistedEngineState, StateOp } from './types'
import { buildWorld, northBy, SetMarks, type WorldPlace } from './world.testkit'

const WELL: WorldPlace = { n: 1, id: 'wells-a', name: 'The Well', layer: 0, lat: 51.5, lon: -1.0 }
const W0 = Date.UTC(2026, 5, 14, 10, 0, 0)

class FakePosition implements PositionSource {
  watches: Array<{ minIntervalMs: number; highAccuracy: boolean; stopped: boolean }> = []
  private onFix: Array<(r: RawFix) => void> = []
  private onError: Array<(e: { code: 'denied' | 'unavailable' | 'timeout' }) => void> = []
  watch(opts: { minIntervalMs: number; highAccuracy: boolean }, onFix: (r: RawFix) => void, onError: (e: { code: 'denied' | 'unavailable' | 'timeout' }) => void) {
    const w = { ...opts, stopped: false }
    this.watches.push(w)
    this.onFix.push(onFix)
    this.onError.push(onError)
    return () => {
      w.stopped = true
    }
  }
  /** Delivers a fix to every watch that has not been stopped; a stopped watch could still call a late callback. */
  send(r: RawFix, includeStopped = false) {
    this.watches.forEach((w, i) => {
      if (!w.stopped || includeStopped) (this.onFix[i] as (r: RawFix) => void)(r)
    })
  }
  fail(code: 'denied' | 'unavailable' | 'timeout') {
    this.onError.forEach((f) => f({ code }))
  }
  get live() {
    return this.watches.filter((w) => !w.stopped)
  }
}

class FakeStore implements StateStore {
  state = emptyState()
  log: string[]
  applied: StateOp[][] = []
  delayMs = 0
  constructor(log: string[]) {
    this.log = log
  }
  async load(): Promise<PersistedEngineState> {
    this.log.push('load')
    return toPersisted(this.state)
  }
  async apply(ops: StateOp[]): Promise<void> {
    this.log.push('apply:begin')
    await Promise.resolve()
    applyOps(this.state, ops)
    this.applied.push(ops)
    this.log.push('apply:end')
  }
}

function setup(over: { settings?: Partial<AlertSettings>; places?: WorldPlace[]; marks?: SetMarks; state?: PersistedEngineState } = {}) {
  const log: string[] = []
  const position = new FakePosition()
  const store = new FakeStore(log)
  if (over.state) store.state = fromPersisted(over.state)
  let elapsed = 0
  /** Wall time that passed while the page's own clock stood still (a phone asleep). */
  let wallAhead = 0
  const clock: Clock = { wallMs: () => W0 + elapsed + wallAhead, elapsedMs: () => elapsed, utcOffsetMin: () => 0 }
  const buzzer: Buzzer = { buzz: (p) => log.push(`buzz:${p.join(',')}`) }
  const world = buildWorld(over.places ?? [WELL])
  const cards: AlertModel[] = []
  const problems: string[] = []
  let settings = resolveSettings(over.settings)
  const session = new WhileOpenSession({
    position,
    store,
    clock,
    buzzer,
    index: world.index,
    directory: world.directory,
    marks: over.marks ?? new SetMarks(),
    settings: () => settings,
    onAlert: (m) => {
      log.push('alert')
      cards.push(m)
    },
    onProblem: (code) => problems.push(code),
  })
  const at = (t: number, south: number, o: Partial<RawFix> = {}): RawFix => ({
    wallMs: W0 + t,
    lat: northBy(WELL.lat, -south),
    lon: WELL.lon,
    accuracyM: 30,
    speedMps: 1.4,
    ...o,
  })
  const feed = async (t: number, south: number, o: Partial<RawFix> = {}) => {
    elapsed = t
    position.send(at(t, south, o))
    await session.idle()
  }
  return { session, position, store, log, cards, problems, feed, setSettings: (s: Partial<AlertSettings>) => (settings = resolveSettings({ ...settings, ...s })), setElapsed: (t: number) => (elapsed = t), sleep: (ms: number) => (wallAhead += ms) }
}

describe('the while-open session (alerts.md section 9)', () => {
  it('CU-ALERT-230 start loads the told places and starts one watch, at the first plan: half the 20 s interval, high accuracy [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    expect(s.log).toEqual(['load'])
    expect(s.position.live).toEqual([{ minIntervalMs: 10000, highAccuracy: true, stopped: false }])
    expect(s.session.running).toBe(true)
  })

  it('CU-ALERT-231 an alert applies its state operations first, then shows the card, then buzzes [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    s.log.length = 0
    await s.feed(0, 60)
    await s.feed(5000, 55)
    expect(s.log).toEqual(['apply:begin', 'apply:end', 'alert', `buzz:${POLICY.buzzPattern.join(',')}`])
    expect(s.cards).toHaveLength(1)
    expect(s.cards[0]?.title).toBe('The Well')
  })

  it('CU-ALERT-232 a fix that makes no state change applies nothing and shows nothing [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    s.log.length = 0
    await s.feed(0, 600)
    expect(s.log).toEqual([])
    expect(s.cards).toEqual([])
  })

  it('CU-ALERT-233 the operations reach the store in the order the engine gave them [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    await s.feed(0, 60)
    await s.feed(5000, 55)
    const last = s.store.applied[s.store.applied.length - 1] as StateOp[]
    expect(last.map((o) => o.op)).toEqual(['fire', 'log', 'pruneLog'])
    expect(s.store.state.fired.get('wells-a')?.left).toBe(false)
  })

  it('CU-ALERT-234 buzz quiet gives the card but no buzz [REQ-12]', async () => {
    const s = setup({ settings: { buzz: 'quiet' } })
    await s.session.start()
    s.log.length = 0
    await s.feed(0, 60, { accuracyM: 20 })
    expect(s.cards).toHaveLength(1)
    expect(s.log.some((l) => l.startsWith('buzz'))).toBe(false)
  })

  it('CU-ALERT-235 sound and vibrate both buzz [REQ-12]', async () => {
    for (const buzz of ['vibrate', 'sound'] as const) {
      const s = setup({ settings: { buzz } })
      await s.session.start()
      await s.feed(0, 60, { accuracyM: 20 })
      expect(s.log.some((l) => l.startsWith('buzz')), buzz).toBe(true)
    }
  })

  it('CU-ALERT-236 quiet hours give neither card nor buzz and mark nothing told [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    await s.feed(0, 60, { accuracyM: 20, wallMs: Date.UTC(2026, 5, 14, 23, 0) })
    expect(s.cards).toEqual([])
    expect(s.log.some((l) => l.startsWith('buzz'))).toBe(false)
    expect(s.store.state.fired.size).toBe(0)
  })

  it('CU-ALERT-237 stop removes the watch, ignores late fixes, and keeps the count of inside fixes for the next start [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    await s.feed(0, 60)
    s.session.stop()
    expect(s.position.live).toEqual([])
    expect(s.session.running).toBe(false)
    // a position that was already on its way when the watch was removed
    s.position.send({ wallMs: W0 + 1000, lat: northBy(WELL.lat, -60), lon: WELL.lon, accuracyM: 30, speedMps: 1.4 }, true)
    await s.session.idle()
    expect(s.cards).toEqual([])
    await s.session.start()
    expect(s.position.live).toHaveLength(1)
    await s.feed(5000, 55)
    expect(s.cards).toHaveLength(1) // the first fix before the stop counted
  })

  it('CU-ALERT-238 told places given at start are honoured [REQ-12]', async () => {
    const state: PersistedEngineState = {
      fired: [{ placeId: 'wells-a', firedMs: W0 - 60000, rearmMs: W0 + 1e12, left: false, lat5: 5150000, lon5: -100000, radiusM: 100 }],
      alertLog: [],
    }
    const s = setup({ state })
    await s.session.start()
    await s.feed(0, 60, { accuracyM: 20 })
    expect(s.cards).toEqual([])
  })

  it('CU-ALERT-239 each start reads the store again, so a place told while exploring is not told in the app [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    s.session.stop()
    applyOps(s.store.state, [{ op: 'fire', placeId: 'wells-a', firedMs: W0, rearmMs: W0 + 1e12, lat5: 5150000, lon5: -100000, radiusM: 100 }])
    await s.session.start()
    await s.feed(0, 60, { accuracyM: 20 })
    expect(s.cards).toEqual([])
  })

  it('CU-ALERT-240 start twice does not start two watches [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    await s.session.start()
    expect(s.position.live).toHaveLength(1)
  })

  it('CU-ALERT-241 there is never more than one card: a second alert replaces the first [REQ-12]', async () => {
    const places: WorldPlace[] = [WELL, { n: 2, id: 'wells-b', name: 'Second', layer: 0, lat: 51.6, lon: -1.0 }]
    const s = setup({ places })
    await s.session.start()
    await s.feed(0, 60, { accuracyM: 20 })
    expect(s.session.card?.title).toBe('The Well')
    s.setElapsed(300000)
    s.position.send({ wallMs: W0 + 300000, lat: northBy(51.6, -60), lon: -1.0, accuracyM: 20, speedMps: 1.4 })
    await s.session.idle()
    expect(s.cards).toHaveLength(2)
    expect(s.session.card?.title).toBe('Second')
  })

  it('CU-ALERT-242 Not now re-arms the places of the card to 24 hours from the tap and clears the card [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    await s.feed(0, 60, { accuracyM: 20 })
    s.setElapsed(70000)
    await s.session.notNow()
    expect(s.session.card).toBeNull()
    expect(s.store.state.fired.get('wells-a')?.rearmMs).toBe(W0 + 70000 + 86400000)
  })

  it('CU-ALERT-243 Not now with no card does nothing [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    s.log.length = 0
    await s.session.notNow()
    expect(s.log).toEqual([])
  })

  it('CU-ALERT-244 a new plan restarts the watch at half the new interval [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    await s.feed(1000, 220) // 220 m from the well: level 0, 5000 ms
    expect(s.position.live).toEqual([{ minIntervalMs: 2500, highAccuracy: true, stopped: false }])
    expect(s.position.watches).toHaveLength(2)
    await s.feed(61000, 5000) // far away: level 3 is wanted, but a slower level waits a minute: no change yet
    expect(s.position.watches).toHaveLength(2)
    await s.feed(121000, 5000) // a minute of wanting it: level 3, 90 s
    expect(s.position.live).toEqual([{ minIntervalMs: 45000, highAccuracy: true, stopped: false }])
    expect(s.position.watches).toHaveLength(3)
  })

  it('CU-ALERT-245 a change of plan within 10 s of the last one waits until 10 s have passed [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    // a cyclist (5 m/s) 450 m from the well: the interval is cut to cross the 300 m gap at 8 m/s, about 18.75 s
    await s.feed(1000, 450, { speedMps: 5 })
    expect(s.position.watches).toHaveLength(2)
    // 430 m, 5 s later: the interval would change again, but not within 10 s of the last change
    await s.feed(6000, 430, { speedMps: 5 })
    expect(s.position.watches).toHaveLength(2)
    // 406 m at 12 s: 11 s after the last change, so it is applied (256 m gap x 62.5 = 16 s, half is 8 s)
    await s.feed(12000, 406, { speedMps: 5 })
    expect(s.position.watches).toHaveLength(3)
    expect(Math.abs((s.position.live[0] as { minIntervalMs: number }).minIntervalMs - 8000)).toBeLessThanOrEqual(2)
  })

  it('CU-ALERT-246 a position error is passed on and the session keeps running [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    s.position.fail('denied')
    expect(s.problems).toEqual(['denied'])
    expect(s.session.running).toBe(true)
  })

  it('CU-ALERT-247 fixes are handled one at a time, in order, even when the store is slow [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    s.log.length = 0
    s.setElapsed(0)
    s.position.send({ wallMs: W0, lat: northBy(WELL.lat, -60), lon: WELL.lon, accuracyM: 30, speedMps: 1.4 })
    s.setElapsed(5000)
    s.position.send({ wallMs: W0 + 5000, lat: northBy(WELL.lat, -55), lon: WELL.lon, accuracyM: 30, speedMps: 1.4 })
    await s.session.idle()
    expect(s.cards).toHaveLength(1)
    expect(s.log.indexOf('alert')).toBeGreaterThan(s.log.lastIndexOf('apply:begin') - 1)
  })

  it('CU-ALERT-248 the monotonic time of a fix is the clock at the moment it arrives, not the position time [REQ-12]', async () => {
    const s = setup()
    await s.session.start()
    // two fixes the clock says are 1 s apart but whose own times are the same: the second is not stale
    s.setElapsed(1000)
    s.position.send({ wallMs: W0, lat: northBy(WELL.lat, -600), lon: WELL.lon, accuracyM: 30, speedMps: 1.4 })
    s.setElapsed(2000)
    s.position.send({ wallMs: W0, lat: northBy(WELL.lat, -600), lon: WELL.lon, accuracyM: 30, speedMps: 1.4 })
    await s.session.idle()
    expect(s.session.lastReason).toBe('idle')
  })

  it('CU-ALERT-249 reload with new settings takes effect for the next fix [REQ-12]', async () => {
    const s = setup({ settings: { layerKeys: ['goldsworthy'] } })
    await s.session.start()
    await s.feed(0, 60, { accuracyM: 20 })
    expect(s.cards).toEqual([])
    s.setSettings({ layerKeys: ['wells'] })
    s.session.reload()
    await s.feed(5000, 60, { accuracyM: 20 })
    expect(s.cards).toHaveLength(1)
  })

  // trips.md 6.2, third version (review 5, L6 and M4): a pause of watching under five minutes by the wall clock (the
  // screen locked at the lights, a glance at another app) keeps the driving state; one of five minutes or more empties it.
  it('CU-ALERT-271 a pause of 60 s keeps the driving state, so the car stays quiet; a pause of five minutes by the wall clock empties it, even when the page\'s own clock stood still, and the place is told at once [REQ-12] [REQ-21]', async () => {
    const drive = async () => {
      const s = setup()
      await s.session.start()
      for (let t = 0; t <= 20000; t += 5000) await s.feed(t, 385 - (13 * t) / 1000, { accuracyM: 10, speedMps: 13 }) // latched at 125 m south
      await s.feed(25000, 120, { accuracyM: 10, speedMps: 1 })
      await s.feed(30000, 115, { accuracyM: 10, speedMps: 1 }) // smoothed 4: the latch alone holds
      expect(s.session.quietForSpeed).toBe(true)
      s.session.stop()
      return s
    }
    // shown again 60 s on, at the well: still driving, so quiet
    const short = await drive()
    short.setElapsed(90000)
    await short.session.start()
    expect(short.session.quietForSpeed).toBe(true)
    await short.feed(95000, 60, { accuracyM: 10, speedMps: 1 })
    expect(short.cards).toHaveLength(0)
    // shown again five minutes on by the wall clock, while the page's clock stood still (asleep): emptied, told at once
    const long = await drive()
    long.sleep(300000)
    await long.session.start()
    expect(long.session.quietForSpeed).toBe(false)
    await long.feed(35000, 60, { accuracyM: 10, speedMps: 1 })
    expect(long.cards).toHaveLength(1)
    // 4 minutes 59.999 s is not enough
    const almost = await drive()
    almost.sleep(299999)
    await almost.session.start()
    expect(almost.session.quietForSpeed).toBe(true)
  })

  // trips.md 6.2, fourth version (review 5's third round, N3): after a shorter pause the five minutes run in real time,
  // whether or not the page's own clock ran while the phone slept.
  it('CU-ALERT-294 review 5 N3: parked, the phone locked, the app opened at the place 4 min 40 s later: told five minutes after the last fast travel by the wall clock, whether the page clock stood still or not (as third built, 570 s after parking when it stood still) [REQ-12] [REQ-21]', async () => {
    const drive = async () => {
      const s = setup()
      await s.session.start()
      for (let t = 0; t <= 20000; t += 5000) await s.feed(t, 385 - (13 * t) / 1000, { accuracyM: 10, speedMps: 13 }) // latched at t = 20 s
      await s.feed(25000, 120, { accuracyM: 10, speedMps: 1 })
      await s.feed(30000, 115, { accuracyM: 10, speedMps: 0 }) // parked; the last fast travel was at t = 20 s
      s.session.stop()
      return s
    }
    /** Standing at the well after the pause, a fix every 5 s by the page clock from `t0`: wall seconds after the stop when told. */
    const standing = async (s: Awaited<ReturnType<typeof drive>>, t0: number, wallAtT0: number) => {
      await s.session.start()
      expect(s.session.quietForSpeed).toBe(true)
      for (let k = 0; k < 120; k++) {
        await s.feed(t0 + 5000 * k, 60, { accuracyM: 10, speedMps: 0 })
        if (s.cards.length > 0) return (wallAtT0 + 5000 * k) / 1000
      }
      return null
    }
    // the page clock stood still: 280 s by the wall, 0 by the page; told at the first fix 300 s after the last fast travel
    const asleep = await drive()
    asleep.sleep(280000)
    expect(await standing(asleep, 30000, 280000)).toBe(290)
    // the page clock ran: the same wall moment
    const awake = await drive()
    awake.setElapsed(310000)
    expect(await standing(awake, 310000, 280000)).toBe(290)
  })

  // Review 5's fourth round, P2: a pause that cannot be measured is taken as a long one.
  const parked = async () => {
    const s = setup()
    await s.session.start()
    for (let t = 0; t <= 20000; t += 5000) await s.feed(t, 385 - (13 * t) / 1000, { accuracyM: 10, speedMps: 13 }) // latched at t = 20 s
    await s.feed(25000, 120, { accuracyM: 10, speedMps: 1 })
    await s.feed(30000, 115, { accuracyM: 10, speedMps: 0 }) // parked
    expect(s.session.quietForSpeed).toBe(true)
    s.session.stop()
    return s
  }

  it('CU-ALERT-295 review 5 P2: the wall clock set back while the app was hidden (a negative pause) empties the driving state, so the person at the place is told at once [REQ-12] [REQ-21]', async () => {
    const s = await parked()
    s.sleep(-60000) // the phone's clock set back a minute while hidden; the page's clock stood still
    await s.session.start()
    expect(s.session.quietForSpeed).toBe(false)
    await s.feed(35000, 60, { accuracyM: 10, speedMps: 0 })
    expect(s.cards).toHaveLength(1)
  })

  it('CU-ALERT-296 review 5 P2: a stop that comes while a start is still loading its stored state keeps the earlier stop\'s time, so a long absence is not taken for a short one [REQ-12] [REQ-21]', async () => {
    const s = await parked() // stopped at t = 30 s
    s.sleep(600000) // away ten minutes
    const loading = s.session.start() // shown again: the stored state is being loaded ...
    s.session.stop() // ... and hidden again before it is
    await loading
    s.sleep(10000)
    await s.session.start() // shown 10 s after that second stop, 610 s after the first
    expect(s.session.quietForSpeed).toBe(false)
  })
})
