import { beforeAll, describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { AlertOutboxRow, PlaceRow } from '@rocks/core/ports'
import { FakeAlerts } from '../adapters/alerts/fake'
import { FakeLog } from '../adapters/log/fake'
import { FakePrefs } from '../adapters/prefs/fake'
import { openFixtureStores } from '../adapters/storage/testing/fixtureStores'
import type { FixtureStores } from '../adapters/storage/testing/fixtureStores'
import { MarksSync, configurePlugin, drainOutbox, handOver } from './handover'
import type { HandoverDeps, MarkIds } from './handover'
import { APPLIED_KEY, createAppliedLedger, createVisitedApplier } from './outbox'
import { defaultAlertsPrefs } from './settings'
import { TapHandler } from './taps'

const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
const files = { pointsPath: '/data/points/p.pts', placesDbPath: '/db/placesSQLite.db', dataVersion: 'v1', contentHash: 'abc' }

let stores: FixtureStores
let place: PlaceRow
beforeAll(async () => {
  stores = await openFixtureStores('v1')
  place = (await stores.places.byNumber(1)) as PlaceRow
})

function rig(over: Partial<HandoverDeps> = {}) {
  const alerts = new FakeAlerts().setAvailable(true)
  const log = new FakeLog()
  const prefs = defaultAlertsPrefs()
  prefs.disclosureVersion = 1
  const marks: { visited: Set<string>; wanted: Set<string>; hidden: Set<string> } = { visited: new Set(), wanted: new Set(), hidden: new Set() }
  const applied: AlertOutboxRow[][] = []
  const deps: HandoverDeps = {
    alerts,
    log,
    userAgent: 'InterestingRocks/0.1 test',
    prefs: () => prefs,
    units: () => 'km',
    canMark: () => true,
    dataFiles: async () => files,
    marks: (): MarkIds => marks,
    applyVisited: async (rows) => {
      applied.push([...rows])
      for (const r of rows) marks.visited.add(r.placeId)
      return rows.map((r) => r.id)
    },
    ...over,
  }
  return { alerts, log, prefs, marks, deps, applied, sync: new MarksSync(alerts, log) }
}

describe('the hand-over to the plugin', () => {
  it('AU-ALERT-40 the calls go in the design order: configure, setDataFiles, drain and acknowledge, setMarks, takeTaps, getStatus [REQ-12]', async () => {
    const r = rig()
    r.alerts.addOutboxRow({ placeId: 'a', atMs: NOON })
    r.marks.wanted.add('w')
    const res = await handOver(r.deps, r.sync)
    expect(r.alerts.calls).toEqual(['configure', 'setDataFiles', 'drainOutbox', 'ackOutbox', 'setMarks', 'takeTaps', 'getStatus'])
    expect(res).toMatchObject({ ran: true, configured: true, dataReady: true, applied: 1 })
    // the visit applied from the outbox is in the visited set the plugin was given afterwards
    expect(r.alerts.marks).toEqual({ visited: ['a'], wanted: ['w'], hidden: [] })
    expect(r.alerts.dataFiles).toEqual(files)
  })

  it('AU-ALERT-41 the plugin gets the saved settings with the app units, the accepted disclosure and the app token [REQ-12][REQ-06]', async () => {
    const r = rig()
    r.prefs.settings.nearness = 'wide'
    await handOver(r.deps, r.sync)
    expect(r.alerts.settings).toMatchObject({ nearness: 'wide', units: 'km' })
    expect(r.alerts.disclosureVersion).toBe(1)
    expect(r.alerts.userAgent).toBe('InterestingRocks/0.1 test')
    expect(r.alerts.settings?.layerKeys).toHaveLength(13)
  })

  it('AU-ALERT-41b the plugin is told with the settings whether "Mark visited" is allowed: only when signed in (I-25) [REQ-12][REQ-09]', async () => {
    let signedIn = false
    const r = rig({ canMark: () => signedIn })
    await handOver(r.deps, r.sync)
    expect(r.alerts.canMarkVisited).toBe(false)
    signedIn = true
    await configurePlugin(r.deps)
    expect(r.alerts.canMarkVisited).toBe(true)
    expect(r.alerts.calls.filter((c) => c === 'configure')).toHaveLength(2)
  })

  it('AU-ALERT-42 nothing is called while the plugin is not the phone [REQ-12]', async () => {
    const r = rig({ alerts: new FakeAlerts() })
    const res = await handOver(r.deps, r.sync)
    expect(res).toMatchObject({ ran: false, taps: [], status: null })
    expect((r.deps.alerts as FakeAlerts).calls).toEqual([])
  })

  it('AU-ALERT-43 one failing step never stops the next, and nothing is thrown [REQ-12]', async () => {
    const r = rig()
    r.alerts.failAlways('configure', 'BAD_ARGUMENT')
    r.alerts.failAlways('setDataFiles', 'DATA_MISMATCH')
    r.alerts.failAlways('drainOutbox')
    r.alerts.addTap({ tapId: 't1', placeIds: ['x'] })
    const res = await handOver(r.deps, r.sync)
    expect(res).toMatchObject({ configured: false, dataReady: false, applied: 0 })
    expect(res.taps).toHaveLength(1)
    expect(res.status?.state).toBe('off')
    expect(r.log.find('could not be')).not.toHaveLength(0)
  })

  it('AU-ALERT-44 no installed places means the plugin is not given any, and the page knows the data is not ready [REQ-12]', async () => {
    const r = rig({ dataFiles: async () => null })
    const res = await handOver(r.deps, r.sync)
    expect(res.dataReady).toBe(false)
    expect(r.alerts.calls).not.toContain('setDataFiles')
  })
})

describe('the notification outbox', () => {
  it('AU-ALERT-45 every row is drained exactly once: applied, then acknowledged, then gone; a second hand-over finds nothing [REQ-12][REQ-09]', async () => {
    const r = rig()
    for (const id of ['a', 'b', 'c']) r.alerts.addOutboxRow({ placeId: id })
    await handOver(r.deps, r.sync)
    await handOver(r.deps, r.sync)
    expect(r.applied.flat().map((x) => x.placeId)).toEqual(['a', 'b', 'c'])
    expect(r.alerts.acked.outbox).toEqual(['row-1', 'row-2', 'row-3'])
    expect(r.alerts.outbox).toEqual([])
  })

  it('AU-ALERT-46 a crash before the apply replays and applies; a crash between the apply and the acknowledgement replays and writes nothing new [REQ-12][REQ-09]', async () => {
    const user = stores.user
    const log = new FakeLog()
    const clock = new FakeClock({ nowMs: NOON })
    const apply = createVisitedApplier({ user, place: async () => null, clock, log })
    const alerts = new FakeAlerts().setAvailable(true)
    alerts.addOutboxRow({ placeId: place.id, atMs: NOON - 3600_000, snapshot: { name: place.name, layerKey: 'wells', lat5: place.lat5, lon5: place.lon5 } })

    // crash before the apply: the row is still there
    alerts.failNext('drainOutbox')
    expect(await drainOutbox({ alerts, log, applyVisited: apply })).toBe(0)
    expect((await user.visitedIds()).size).toBe(0)
    expect(alerts.outbox).toHaveLength(1)

    // crash between the apply and the acknowledgement: the visit is written, the row stays
    alerts.failNext('ackOutbox')
    await drainOutbox({ alerts, log, applyVisited: apply })
    expect([...(await user.visitedIds())]).toEqual([place.id])
    expect(alerts.outbox).toHaveLength(1)
    const first = (await user.visitedPage(10, 0))[0]
    expect(first).toMatchObject({ placeId: place.id, source: 'notification', visitedOn: '2026-12-09', snapName: place.name })

    // the replay changes nothing and clears the row, even when the clock has moved on a day
    clock.advance(86_400_000)
    expect(await drainOutbox({ alerts, log, applyVisited: apply })).toBe(1)
    expect(alerts.outbox).toEqual([])
    expect((await user.visitedPage(10, 0))[0]).toEqual(first)
  })

  it('AU-ALERT-46d signed out, a Mark visited row from an older notification writes nothing and waits; it is applied once the person is signed in (I-25) [REQ-09][REQ-12]', async () => {
    const user = stores.user
    const log = new FakeLog()
    const clock = new FakeClock({ nowMs: NOON })
    let signedIn = false
    // A place of its own: the user database is shared by the tests of this file.
    const other = (await stores.places.byNumber(2)) as PlaceRow
    const before = [...(await user.visitedIds())]
    expect(before).not.toContain(other.id)
    const apply = createVisitedApplier({ user, place: async () => null, clock, log, canWrite: () => signedIn })
    const alerts = new FakeAlerts().setAvailable(true)
    alerts.addOutboxRow({ placeId: other.id, atMs: NOON - 60_000, snapshot: { name: other.name, layerKey: 'wells', lat5: other.lat5, lon5: other.lon5 } })
    expect(await drainOutbox({ alerts, log, applyVisited: apply })).toBe(0)
    expect([...(await user.visitedIds())]).toEqual(before)
    expect(alerts.outbox).toHaveLength(1)
    // Signed in: the row (written while marking was allowed, before a sign-out) is applied and acknowledged.
    signedIn = true
    expect(await drainOutbox({ alerts, log, applyVisited: apply })).toBe(1)
    expect(await user.visitedIds()).toContain(other.id)
    expect(alerts.outbox).toEqual([])
    await user.clearVisited(other.id, NOON)
  })

  it('AU-ALERT-46b a row that was applied is never applied again, even when the person un-marked the place before the replay [REQ-09]', async () => {
    const user = stores.user
    const log = new FakeLog()
    const clock = new FakeClock({ nowMs: NOON })
    const prefs = new FakePrefs()
    const alerts = new FakeAlerts().setAvailable(true)
    alerts.addOutboxRow({ placeId: place.id, atMs: NOON - 3600_000, snapshot: { name: place.name, layerKey: 'wells', lat5: place.lat5, lon5: place.lon5 } })
    const apply = () => createVisitedApplier({ user, place: async () => null, clock, log, applied: createAppliedLedger(prefs, clock, log) })

    alerts.failNext('ackOutbox') // applied, but the acknowledgement is lost: the row stays native
    await drainOutbox({ alerts, log, applyVisited: apply() })
    expect([...(await user.visitedIds())]).toEqual([place.id])
    expect(alerts.outbox).toHaveLength(1)

    await user.clearVisited(place.id, NOON) // the person changes their mind
    // the next start: a new applier (a new ledger object over the same saved ids) sees the same row again
    expect(await drainOutbox({ alerts, log, applyVisited: apply() })).toBe(1)
    expect((await user.visitedIds()).size).toBe(0)
    expect(alerts.outbox).toEqual([]) // and the row is acknowledged and gone
  })

  it('AU-ALERT-46c the ledger keeps ids for 30 days and no more, and a damaged one is read as empty [REQ-09]', async () => {
    const log = new FakeLog()
    const clock = new FakeClock({ nowMs: NOON })
    const prefs = new FakePrefs()
    const ledger = createAppliedLedger(prefs, clock, log)
    await ledger.record(['old'])
    clock.advance(31 * 86_400_000)
    await ledger.record(['new'])
    expect([...(await createAppliedLedger(prefs, clock, log).seen())]).toEqual(['new'])
    await prefs.set(APPLIED_KEY, { not: 'a list' })
    expect((await createAppliedLedger(prefs, clock, log).seen()).size).toBe(0)
  })

  it('AU-ALERT-47 the day of a visit is the local day of the tap, a row with no snapshot takes the place from the database, and an unknown place is still recorded by id [REQ-09]', async () => {
    const { user } = await openFixtureStores('v1')
    const log = new FakeLog()
    const clock = new FakeClock({ nowMs: Date.UTC(2026, 6, 15, 12, 0, 0) })
    clock.setOffset(60)
    const apply = createVisitedApplier({
      user,
      place: async (id) => (id === place.id ? { row: place, layerKey: 'goldsworthy' } : null),
      clock,
      log,
    })
    // 23:30 UTC on the 14th is half past midnight on the 15th in British Summer Time
    const rows: AlertOutboxRow[] = [
      { id: 'r1', seq: 1, action: 'visited', placeId: place.id, atMs: Date.UTC(2026, 6, 14, 23, 30), alertId: 'x', snapshot: null },
      { id: 'r2', seq: 2, action: 'visited', placeId: 'gone-1', atMs: Date.UTC(2026, 6, 14, 10, 0), alertId: 'y', snapshot: null },
    ]
    expect(await apply(rows)).toEqual(['r1', 'r2'])
    const saved = await user.visitedPage(10, 0)
    expect(saved.find((v) => v.placeId === place.id)).toMatchObject({ visitedOn: '2026-07-15', snapName: place.name, snapLayer: 'goldsworthy' })
    expect(saved.find((v) => v.placeId === 'gone-1')).toMatchObject({ visitedOn: '2026-07-14', snapName: 'gone-1' })
  })

  it('AU-ALERT-48 a row that cannot be written is not acknowledged, and the rows after it still are [REQ-12]', async () => {
    const { user } = await openFixtureStores('v1')
    const log = new FakeLog()
    const realSet = user.setVisited.bind(user)
    user.setVisited = async (snap, on, source, now) => {
      if (snap.placeId === 'bad') throw new Error('disk full')
      return realSet(snap, on, source, now)
    }
    const apply = createVisitedApplier({ user, place: async () => null, clock: new FakeClock({ nowMs: NOON }), log })
    const mk = (id: string, seq: number): AlertOutboxRow => ({ id: `r${seq}`, seq, action: 'visited', placeId: id, atMs: NOON, alertId: 'a', snapshot: null })
    expect(await apply([mk('p1', 1), mk('bad', 2), mk('p3', 3)])).toEqual(['r1', 'r3'])
    expect(log.find('could not be written')).toHaveLength(1)
  })

  it('AU-ALERT-49 the marks store is told once after a batch that wrote something, and not after one that wrote nothing [REQ-09]', async () => {
    const { user } = await openFixtureStores('v1')
    let told = 0
    const apply = createVisitedApplier({ user, place: async () => null, clock: new FakeClock({ nowMs: NOON }), log: new FakeLog(), written: () => void told++ })
    const row = (id: string, seq: number): AlertOutboxRow => ({ id: `r${seq}`, seq, action: 'visited', placeId: id, atMs: NOON, alertId: 'a', snapshot: null })
    await apply([row('p1', 1), row('p2', 2)])
    expect(told).toBe(1)
    await apply([row('p1', 3)])
    expect(told).toBe(1)
  })
})

describe('marks handed to the plugin', () => {
  it('AU-ALERT-50 the first send is the whole set; later sends are the difference; a failed send is followed by the whole set [REQ-12]', async () => {
    const r = rig()
    const m = r.marks
    m.visited.add('a')
    await r.sync.sync(m)
    expect(r.alerts.log.at(-1)).toMatchObject({ name: 'setMarks', args: { replace: { visited: ['a'], wanted: [], hidden: [] } } })
    m.visited.add('b')
    m.wanted.add('w')
    await r.sync.sync(m)
    expect(r.alerts.log.at(-1)).toMatchObject({ args: { add: { visited: ['b'], wanted: ['w'] } } })
    m.visited.delete('a')
    await r.sync.sync(m)
    expect(r.alerts.log.at(-1)).toMatchObject({ args: { remove: { visited: ['a'] } } })
    const calls = r.alerts.calls.length
    await r.sync.sync(m)
    expect(r.alerts.calls.length).toBe(calls)
    r.alerts.failNext('setMarks')
    m.visited.add('c')
    expect(await r.sync.sync(m)).toBe(false)
    expect(await r.sync.sync(m)).toBe(true)
    expect(r.alerts.log.at(-1)).toMatchObject({ args: { replace: { visited: ['b', 'c'], wanted: ['w'] } } })
    expect(r.alerts.marks.visited).toEqual(['b', 'c'])
  })
})

describe('notification taps', () => {
  function taps() {
    const alerts = new FakeAlerts().setAvailable(true)
    const opened: string[] = []
    const h = new TapHandler({
      alerts,
      log: new FakeLog(),
      openPlace: async (id) => void opened.push(`place:${id}`),
      openPlaces: (ids) => void opened.push(`places:${ids.join(',')}`),
      openWay: (id) => void opened.push(`way:${id}`),
      openAlerts: () => void opened.push('alerts'),
    })
    return { alerts, opened, h }
  }

  it('AU-ALERT-51 a tap on one place opens its card, several open the chooser, Directions falls back to the way view, a notice opens the alerts screen; each is acknowledged [REQ-12]', async () => {
    const { alerts, opened, h } = taps()
    await h.handleAll([
      { tapId: 't1', kind: 'place', placeIds: ['p1'], navigate: false, problem: null },
      { tapId: 't2', kind: 'places', placeIds: ['p1', 'p2'], navigate: false, problem: null },
      { tapId: 't3', kind: 'place', placeIds: ['p3'], navigate: true, problem: null },
      { tapId: 't4', kind: 'problem', placeIds: [], navigate: false, problem: 'location_off' },
      { tapId: 't5', kind: 'status', placeIds: [], navigate: false, problem: null },
    ])
    expect(opened).toEqual(['place:p1', 'places:p1,p2', 'way:p3', 'alerts', 'alerts'])
    expect(alerts.acked.taps).toEqual(['t1', 't2', 't3', 't4', 't5'])
  })

  it('AU-ALERT-52 a tap heard twice (taken at start-up and sent as an event) is acted on once; a failing action still acknowledges [REQ-12]', async () => {
    const { alerts, opened, h } = taps()
    const tap = { tapId: 'same', kind: 'place' as const, placeIds: ['p1'], navigate: false, problem: null }
    await Promise.all([h.handle(tap), h.handle(tap)])
    await h.handle(tap)
    expect(opened).toEqual(['place:p1'])
    expect(alerts.acked.taps).toEqual(['same'])

    const log = new FakeLog()
    const failing = new TapHandler({ alerts, log, openPlace: async () => Promise.reject(new Error('no such place')), openPlaces: () => undefined, openWay: () => undefined, openAlerts: () => undefined })
    await failing.handle({ ...tap, tapId: 'broken' })
    expect(alerts.acked.taps).toEqual(['same', 'broken'])
    expect(log.find('could not be acted on')).toHaveLength(1)
  })

  it('AU-ALERT-53 two taps open one after the other, in order, never over each other [REQ-12]', async () => {
    const alerts = new FakeAlerts().setAvailable(true)
    const order: string[] = []
    const h = new TapHandler({
      alerts,
      log: new FakeLog(),
      openPlace: async (id) => {
        order.push(`start:${id}`)
        await new Promise((r) => setTimeout(r, 5))
        order.push(`end:${id}`)
      },
      openPlaces: () => undefined,
      openWay: () => undefined,
      openAlerts: () => undefined,
    })
    await h.handleAll([
      { tapId: 'a', kind: 'place', placeIds: ['1'], navigate: false, problem: null },
      { tapId: 'b', kind: 'place', placeIds: ['2'], navigate: false, problem: null },
    ])
    expect(order).toEqual(['start:1', 'end:1', 'start:2', 'end:2'])
  })
})
