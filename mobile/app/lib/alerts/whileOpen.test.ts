import { beforeAll, describe, expect, it } from 'vitest'
import type { AlertModel, AlertSettings } from '@rocks/core/alerts'
import { FakeClock } from '@rocks/core/ports'
import type { PlaceRow } from '@rocks/core/ports'
import { createBrowserAlerts } from '../adapters/alerts/browser'
import { FakeLog } from '../adapters/log/fake'
import { FakePosition } from '../adapters/position/fake'
import { openFixtureStores } from '../adapters/storage/testing/fixtureStores'
import type { FixtureStores } from '../adapters/storage/testing/fixtureStores'
import { fixturePoints } from '../map/testkit'
import { defaultAlertSettings } from './settings'
import { WhileOpen } from './whileOpen'

// The engine's own rules are tested in core/src/alerts; this proves the joins: that a walk past a real fixture place, fed
// through the position port, the real points file and the real places database, shows the card once, buzzes once,
// stores what was told, and is silent a second time.

const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
const M_PER_DEG = 111320

class MemoryStorage {
  private m = new Map<string, string>()
  getItem = (k: string) => this.m.get(k) ?? null
  setItem = (k: string, v: string) => void this.m.set(k, v)
  removeItem = (k: string) => void this.m.delete(k)
}

let stores: FixtureStores
let points: ArrayBuffer
let well: PlaceRow
beforeAll(async () => {
  stores = await openFixtureStores('v1')
  points = await fixturePoints()
  const layer = stores.places.info.layers.find((l) => l.key === 'wells')
  const rows = await stores.places.box({ la0: -9e6, la1: 9e6, lo0: -9e6, lo1: 9e6 }, { layers: [layer!.idx], tier1Only: true }, 50)
  // a well far from every other place, so that one place alone is in the alert
  let pick: PlaceRow | undefined
  for (const r of rows.rows) {
    const near = await stores.places.within({ lat5: r.lat5, lon5: r.lon5 }, 600, 5)
    if (near.length === 1) pick = r
  }
  well = pick ?? (rows.rows[0] as PlaceRow)
})

function rig(over: { settings?: Partial<AlertSettings>; visited?: string[]; startMs?: number } = {}) {
  const clock = new FakeClock({ nowMs: over.startMs ?? NOON })
  const position = new FakePosition('granted')
  const alerts = createBrowserAlerts({ position, storage: new MemoryStorage(), nav: { vibrate: () => true } })
  const buzzes: number[][] = []
  const realBuzz = alerts.buzz
  alerts.buzz = async (o) => {
    buzzes.push(o.pattern)
    return realBuzz(o)
  }
  const cards: AlertModel[] = []
  const problems: string[] = []
  const handled: (string | null)[] = []
  const log = new FakeLog()
  const settings: AlertSettings = { ...defaultAlertSettings(), quietHours: { enabled: false, startMin: 1320, endMin: 420 }, ...over.settings }
  const visited = new Set(over.visited ?? [])
  const w = new WhileOpen({
    position,
    alerts,
    clock,
    log,
    loadPoints: async () => points,
    places: () => stores.places,
    meta: () => ({ dataVersion: stores.places.info.dataVersion, contentHash: stores.places.info.contentHash }),
    settings: () => settings,
    marks: () => ({ visited, wanted: new Set(), hidden: new Set() }),
    onAlert: (m) => void cards.push(m),
    onProblem: (c) => void problems.push(c),
    onFixHandled: (r) => void handled.push(r),
  })
  /** One fix `metres` north of the well, then ten seconds pass. */
  const at = async (metres: number, accuracyM = 10) => {
    position.emit({ lat: well.lat5 / 1e5 + metres / M_PER_DEG, lon: well.lon5 / 1e5, accuracyM, speedMps: 1.2, atMs: clock.now() })
    await new Promise((r) => setTimeout(r, 0))
    await w.idle()
    await new Promise((r) => setTimeout(r, 0))
    await w.idle()
    clock.advance(10_000)
  }
  return { w, clock, position, alerts, buzzes, cards, problems, handled, log, at, settings, visited }
}

describe('while-open mode', () => {
  it('AU-ALERT-30 walking past a place gives one card with its name, one buzz, and the told place is stored; nothing more on the way out [REQ-12]', async () => {
    const r = rig()
    await r.w.start()
    expect(r.position.watcherCount).toBe(1)
    for (const m of [600, 400, 300, 200, 150]) await r.at(m)
    expect(r.cards).toHaveLength(0)
    await r.at(60)
    expect(r.cards).toHaveLength(1)
    expect(r.cards[0]?.title).toBe(well.name)
    expect(r.buzzes).toHaveLength(1)
    const state = await r.alerts.loadEngineState()
    expect(state.fired.map((f) => f.placeId)).toEqual([well.id])
    for (const m of [30, 60, 150, 400]) await r.at(m)
    expect(r.cards).toHaveLength(1)
    expect(r.buzzes).toHaveLength(1)
  })

  it('AU-ALERT-31 a second pass inside the silence period shows nothing, even after a restart of the mode [REQ-12]', async () => {
    const r = rig()
    await r.w.start()
    for (const m of [300, 150, 60, 30, 600, 900]) await r.at(m)
    expect(r.cards).toHaveLength(1)
    r.w.stop()
    expect(r.position.watcherCount).toBe(0)
    await r.w.start()
    r.clock.advance(60_000)
    for (const m of [300, 150, 60, 30]) await r.at(m)
    expect(r.cards).toHaveLength(1)
  })

  it('AU-ALERT-32 Quiet style gives the card and no buzz; quiet hours give neither [REQ-12]', async () => {
    const q = rig({ settings: { buzz: 'quiet' } })
    await q.w.start()
    for (const m of [300, 150, 60]) await q.at(m)
    expect(q.cards).toHaveLength(1)
    expect(q.buzzes).toHaveLength(0)

    const night = rig({ settings: { quietHours: { enabled: true, startMin: 1320, endMin: 420 } }, startMs: Date.UTC(2026, 11, 9, 23, 0, 0) })
    await night.w.start()
    for (const m of [300, 150, 60, 30]) await night.at(m)
    expect(night.cards).toHaveLength(0)
    expect(night.buzzes).toHaveLength(0)
  })

  it('AU-ALERT-33 a visited place stays silent when only unvisited places buzz, and speaks again when it is not visited [REQ-12]', async () => {
    const r = rig({ visited: [well.id] })
    await r.w.start()
    for (const m of [300, 150, 60, 30]) await r.at(m)
    expect(r.cards).toHaveLength(0)
    const r2 = rig({ visited: [well.id], settings: { onlyUnvisited: false } })
    await r2.w.start()
    for (const m of [300, 150, 60]) await r2.at(m)
    expect(r2.cards).toHaveLength(1)
  })

  it('AU-ALERT-34 a layer that is not chosen does not buzz, and reload picks a changed choice up without losing what was told [REQ-12]', async () => {
    const r = rig({ settings: { layerKeys: ['goldsworthy'] } })
    await r.w.start()
    for (const m of [300, 150, 60]) await r.at(m)
    expect(r.cards).toHaveLength(0)
    r.settings.layerKeys = ['wells']
    await r.w.reload()
    for (const m of [150, 60]) await r.at(m)
    expect(r.cards).toHaveLength(1)
  })

  it('AU-ALERT-35 Not now shortens the silence to 24 hours: the place can speak again a day later, not before [REQ-12]', async () => {
    const r = rig()
    await r.w.start()
    for (const m of [300, 150, 60]) await r.at(m)
    expect(r.cards).toHaveLength(1)
    const tapped = r.clock.now()
    await r.w.notNow()
    const fired = (await r.alerts.loadEngineState()).fired[0]
    expect(fired?.rearmMs).toBe(tapped + 24 * 3600 * 1000)
    // away and back within the day: nothing
    for (const m of [900, 60]) await r.at(m)
    expect(r.cards).toHaveLength(1)
    // a day later, away and back: it speaks
    r.clock.advance(25 * 3600 * 1000)
    for (const m of [900, 600, 300, 150, 60]) await r.at(m)
    expect(r.cards).toHaveLength(2)
  })

  it('AU-ALERT-36 a position that is too vague, or a jump, gives nothing; denied position is reported as a problem [REQ-12]', async () => {
    const r = rig()
    await r.w.start()
    for (const m of [300, 150, 60]) await r.at(m, 90)
    expect(r.cards).toHaveLength(0)
    r.position.fail('denied')
    expect(r.problems).toEqual(['denied'])
  })

  it('AU-ALERT-38 every decided fix is announced once, in order, with the reason it gave no alert, and null for the one that did [REQ-12]', async () => {
    const r = rig()
    await r.w.start()
    await r.at(600)
    await r.at(60)
    await r.at(30)
    expect(r.handled).toHaveLength(3)
    expect(r.handled[0]).not.toBeNull()
    expect(r.handled[1]).toBeNull()
    expect(r.handled[2]).not.toBeNull()
  })

  it('AU-ALERT-37 it does not start without the places, and says so in the log without throwing [REQ-12]', async () => {
    const r = rig()
    const w = new WhileOpen({
      position: r.position,
      alerts: r.alerts,
      clock: r.clock,
      log: r.log,
      loadPoints: async () => points,
      places: () => null,
      meta: () => ({ dataVersion: 'x', contentHash: 'y' }),
      settings: () => r.settings,
      marks: () => ({ visited: new Set(), wanted: new Set(), hidden: new Set() }),
      onAlert: () => undefined,
    })
    await expect(w.start()).resolves.toBeUndefined()
    expect(w.running).toBe(false)
    expect(r.log.find('could not start')).toHaveLength(1)
    expect(r.position.watcherCount).toBe(0)
  })

  // The status line of S-16 in the while-open mode (trips.md 6.2): the session says whether the engine is quiet for speed now.
  it('AU-ALERT-111 the session reports quietForSpeed: on while driving and across a coarse fix, off two minutes after parking, when the place is told; never with fast travel allowed or while stopped [REQ-12] [REQ-21]', async () => {
    /** One fix `metres` north of the well at a speed, then five seconds pass. Returns quietForSpeed after it. */
    const step = async (r: ReturnType<typeof rig>, metres: number, speedMps: number, accuracyM = 10): Promise<boolean> => {
      r.position.emit({ lat: well.lat5 / 1e5 + metres / M_PER_DEG, lon: well.lon5 / 1e5, accuracyM, speedMps, atMs: r.clock.now() })
      for (let i = 0; i < 2; i++) {
        await new Promise((res) => setTimeout(res, 0))
        await r.w.idle()
      }
      r.clock.advance(5_000)
      return r.w.quietForSpeed
    }
    const drive = async (includeVehicles: boolean): Promise<{ seen: boolean[]; cards: number }> => {
      const r = rig({ settings: { includeVehicles } })
      await r.w.start()
      const seen = [r.w.quietForSpeed, await step(r, 300, 13), await step(r, 250, 13, 500)]
      // parked 60 m from the well: smoothed 6.5, 3.25, then 1.625 at 20 s, when the hold starts; it lets go at 140 s
      const before = r.cards.length
      for (let t = 10; t <= 140; t += 5) seen.push(await step(r, 60, 0))
      const cards = r.cards.length - before
      r.w.stop()
      seen.push(r.w.quietForSpeed)
      return { seen, cards }
    }
    const quiet = await drive(false)
    expect(quiet.seen.slice(0, 3)).toEqual([false, true, true])
    expect(quiet.seen.slice(3, -2).every((q) => q)).toBe(true) // 10 s to 135 s after the first fix
    expect(quiet.seen.slice(-2)).toEqual([false, false]) // 140 s: two minutes at walking pace; then stopped
    expect(quiet.cards).toBe(1) // the well is told once the line has gone
    const allowed = await drive(true)
    expect(allowed.seen.every((q) => !q)).toBe(true)
  })
})
