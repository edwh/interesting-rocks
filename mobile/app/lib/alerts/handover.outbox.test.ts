import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { FakeAlerts } from '../adapters/alerts/fake'
import { FakeLog } from '../adapters/log/fake'
import { openFixtureStores } from '../adapters/storage/testing/fixtureStores'
import { drainOutbox } from './handover'
import { createVisitedApplier } from './outbox'

const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)

// Kept apart from handover.test.ts so it reads on its own: the one rule here is that drainOutbox acknowledges only
// the rows the applier reported safe (handover.ts "apply each batch before acknowledging it", alerts.md outbox rule).
describe('the notification outbox when part of a batch cannot be written', () => {
  it('AU-ALERT-48b a row whose visit could not be written is not acknowledged, stays in the outbox, and is applied at the next hand-over [REQ-12][REQ-09]', async () => {
    const { user } = await openFixtureStores('v1')
    const log = new FakeLog()
    const realSet = user.setVisited.bind(user)
    let diskFull = true
    user.setVisited = async (snap, on, source, now) => {
      if (diskFull && snap.placeId === 'b') throw new Error('disk full')
      return realSet(snap, on, source, now)
    }
    const apply = createVisitedApplier({ user, place: async () => null, clock: new FakeClock({ nowMs: NOON }), log })
    const alerts = new FakeAlerts().setAvailable(true)
    alerts.addOutboxRow({ placeId: 'a', atMs: NOON })
    alerts.addOutboxRow({ placeId: 'b', atMs: NOON })

    expect(await drainOutbox({ alerts, log, applyVisited: apply })).toBe(1)
    expect(alerts.acked.outbox).toEqual(['row-1'])
    expect(alerts.outbox.map((r) => r.placeId)).toEqual(['b'])
    expect([...(await user.visitedIds())]).toEqual(['a'])

    diskFull = false // the next hand-over: the write works again
    expect(await drainOutbox({ alerts, log, applyVisited: apply })).toBe(1)
    expect(alerts.acked.outbox).toEqual(['row-1', 'row-2'])
    expect(alerts.outbox).toEqual([])
    expect([...(await user.visitedIds())].sort()).toEqual(['a', 'b'])
  })
})
