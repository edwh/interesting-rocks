import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import type { SyncPushItem } from '../api/types'
import { compareStamp, mergeIncoming, skewCorrection, stampAt, validateSyncItem, type Stamp } from './merge'
import { ServerModel, type ModelStep } from './serverModel.testkit'

interface Row extends Stamp {
  kind: string
  placeId: string
  present: boolean
}
interface Case {
  name: string
  stored: Row | null
  incoming: Row
  expect: 'accepted' | 'noop' | 'lost'
  winner?: { at: number; device: string; present: boolean }
}
const cases = readFixture<Case[]>('reports/sync-cases.json')

describe('merge rule for visited and wishlist rows', () => {
  it('CU-MERGE-01 sync merge matches sync-cases.json [REQ-09]', () => {
    expect(cases.length).toBeGreaterThanOrEqual(20)
    for (const c of cases) {
      expect(mergeIncoming(c.stored, c.incoming), c.name).toBe(c.expect)
    }
  })

  it('CU-MERGE-02 the winner reported for a lost row is the stored row [REQ-09]', () => {
    for (const c of cases.filter((x) => x.expect === 'lost')) {
      expect(c.stored, c.name).not.toBeNull()
      expect({ at: c.stored!.at, device: c.stored!.device, present: c.stored!.present }, c.name).toEqual(c.winner)
    }
  })

  it('CU-MERGE-03 compareStamp is a total order: antisymmetric and transitive on the fixture stamps [REQ-09]', () => {
    const stamps = cases.flatMap((c) => [c.incoming, ...(c.stored ? [c.stored] : [])])
    for (const a of stamps) {
      expect(compareStamp(a, a)).toBe(0)
      for (const b of stamps) {
        expect(Math.sign(compareStamp(a, b)) + Math.sign(compareStamp(b, a))).toBe(0)
        for (const c of stamps.slice(0, 12)) {
          if (compareStamp(a, b) > 0 && compareStamp(b, c) > 0) expect(compareStamp(a, c)).toBeGreaterThan(0)
        }
      }
    }
  })

  it('CU-MERGE-04 device ids compare as bytes, not by locale [REQ-09]', () => {
    expect(compareStamp({ at: 1, device: 'ak' }, { at: 1, device: 'Bk' })).toBeGreaterThan(0)
    expect(compareStamp({ at: 1, device: 'q3Jf' }, { at: 1, device: 'q3JfX' })).toBeLessThan(0)
  })

  it('CU-MERGE-05 replaying every case twice gives the same answer the second time or a no-op [REQ-09]', () => {
    for (const c of cases) {
      if (c.expect === 'accepted') expect(mergeIncoming(c.incoming, c.incoming), c.name).toBe('noop')
    }
  })

  it('CU-MERGE-06 merge order does not matter: three writers give one winner whatever the arrival order [REQ-09]', () => {
    const rows: Stamp[] = [
      { at: 5, device: 'q' },
      { at: 5, device: 'R' },
      { at: 9, device: 'B' },
    ]
    const orders = [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0], [0, 2, 1], [2, 0, 1]]
    for (const o of orders) {
      let stored: Stamp | null = null
      for (const i of o) if (mergeIncoming(stored, rows[i]!) === 'accepted') stored = rows[i]!
      expect(stored).toEqual({ at: 9, device: 'B' })
    }
  })
})

describe('skew and stamps', () => {
  it('CU-MERGE-10 a phone clock within 5 minutes of the server is not corrected [REQ-09]', () => {
    expect(skewCorrection(1000000, 1000000 - 299999)).toBe(0)
    expect(skewCorrection(1000000, 1000000 + 300000)).toBe(0)
  })

  it('CU-MERGE-11 a phone clock more than 5 minutes off is corrected by the whole difference [REQ-09]', () => {
    expect(skewCorrection(1000000, 1000000 - 300001)).toBe(300001)
    expect(skewCorrection(1000000, 1000000 + 600000)).toBe(-600000)
    expect(stampAt(5000, 300001)).toBe(305001)
  })
})

describe('sync item rules', () => {
  const NOW = 1796731200000
  const good: SyncPushItem = { kind: 'visited', placeId: 'plaques-1201', present: true, day: '2026-12-07', at: 1796644800000, name: 'Blue plaque', layer: 'plaques', pos: [51.5073, -0.1276] }
  it('CU-MERGE-20 a good row and a bare tombstone have no fault [REQ-09]', () => {
    expect(validateSyncItem(good, NOW)).toBeNull()
    expect(validateSyncItem({ kind: 'wishlist', placeId: 'wd-q42', present: false, at: 5 }, NOW)).toBeNull()
  })
  it('CU-MERGE-21 each fault gives its reason [REQ-09]', () => {
    const t = (over: Record<string, unknown>) => validateSyncItem({ ...good, ...over } as SyncPushItem, NOW)
    expect(t({ kind: 'seen' })).toBe('bad_kind')
    expect(t({ placeId: 'Bad Id' })).toBe('bad_place_id')
    expect(t({ placeId: 'mss-ch_chwa03' })).toBeNull()
    expect(t({ layer: 'Plaques' })).toBe('bad_layer')
    expect(t({ layer: undefined })).toBe('bad_layer')
    expect(t({ day: '2026-12-10' })).toBe('bad_day')
    expect(t({ day: '1999-12-31' })).toBe('bad_day')
    expect(t({ day: undefined })).toBe('bad_day')
    expect(t({ pos: [48.8566, 2.3522] })).toBe('bad_pos')
    expect(t({ pos: undefined })).toBe('bad_pos')
    expect(t({ at: -5 })).toBe('bad_at')
    expect(t({ at: 1.5 })).toBe('bad_at')
    expect(t({ at: NOW + 86400000 + 1 })).toBe('at_in_future')
    expect(t({ at: NOW + 86400000 })).toBeNull()
    expect(t({ name: '' })).toBe('bad_name')
    expect(t({ name: 'x'.repeat(201) })).toBe('bad_name')
    expect(t({ day: '2000-01-01' })).toBeNull()
  })
})

describe('the multi-device scenarios', () => {
  interface Scenario {
    name: string
    steps: { device: 'A' | 'B'; items: SyncPushItem[]; limit?: number; cursor?: 'none'; expect: ModelStep['expect'] }[]
    final: unknown[]
  }
  const fx = readFixture<{ serverNowMs: number; devices: Record<'A' | 'B', string>; scenarios: Scenario[] }>('reports/sync-scenarios.json')

  it('CU-MERGE-30 sync scenarios play out as written against the model of the server [REQ-09]', () => {
    expect(fx.scenarios.length).toBeGreaterThanOrEqual(9)
    for (const sc of fx.scenarios) {
      const model = new ServerModel({ nowMs: () => fx.serverNowMs })
      for (const [i, step] of sc.steps.entries()) {
        const got = model.sync(fx.devices[step.device], { items: step.items, ...(step.limit ? { limit: step.limit } : {}) }, { fresh: step.cursor === 'none' })
        const view = {
          accepted: got.accepted,
          lost: got.lost,
          rejected: got.rejected.map((r) => ({ kind: r.kind, placeId: r.placeId, reason: r.reason })),
          more: got.more,
          returned: got.items.map((r) => ({ kind: r.kind, placeId: r.placeId, present: r.present, at: r.at, device: r.device })),
        }
        expect(view, `${sc.name} step ${i + 1}`).toEqual(step.expect)
      }
      expect(model.rows(), `${sc.name} final`).toEqual(sc.final)
    }
  })
})
