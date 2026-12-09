import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, resolveSettings } from './defaults'
import { applyOp, applyOps, emptyState, fromPersisted, toPersisted } from './stateOps'
import type { StateOp } from './types'

const FIRE: StateOp = { op: 'fire', placeId: 'a', firedMs: 1000, rearmMs: 5000, lat5: 5100000, lon5: -100000, radiusM: 100 }

describe('state operations (alerts.md 4.3)', () => {
  it('CU-ALERT-30 fire records the place as told and not yet left [REQ-12]', () => {
    const s = emptyState()
    applyOp(s, FIRE)
    expect(s.fired.get('a')).toEqual({ placeId: 'a', firedMs: 1000, rearmMs: 5000, left: false, lat5: 5100000, lon5: -100000, radiusM: 100 })
  })

  it('CU-ALERT-31 fire again replaces the entry and clears left [REQ-12]', () => {
    const s = emptyState()
    applyOps(s, [FIRE, { op: 'left', placeId: 'a' }, { ...FIRE, firedMs: 9000, rearmMs: 19000 } as StateOp])
    expect(s.fired.get('a')).toMatchObject({ firedMs: 9000, rearmMs: 19000, left: false })
  })

  it('CU-ALERT-32 left marks an entry and does nothing for an unknown place [REQ-12]', () => {
    const s = emptyState()
    applyOps(s, [FIRE, { op: 'left', placeId: 'a' }, { op: 'left', placeId: 'zz' }])
    expect(s.fired.get('a')?.left).toBe(true)
    expect(s.fired.has('zz')).toBe(false)
  })

  it('CU-ALERT-33 rearm sets the re-arm time of an existing entry only [REQ-12]', () => {
    const s = emptyState()
    applyOps(s, [FIRE, { op: 'rearm', placeId: 'a', rearmMs: 2000 }, { op: 'rearm', placeId: 'zz', rearmMs: 2000 }])
    expect(s.fired.get('a')?.rearmMs).toBe(2000)
    expect(s.fired.has('zz')).toBe(false)
  })

  it('CU-ALERT-34 forget removes an entry, also when it is not there [REQ-12]', () => {
    const s = emptyState()
    applyOps(s, [FIRE, { op: 'forget', placeId: 'a' }, { op: 'forget', placeId: 'a' }])
    expect(s.fired.size).toBe(0)
  })

  it('CU-ALERT-35 log keeps the alert times ascending and without repeats; pruneLog drops those before a time [REQ-12]', () => {
    const s = emptyState()
    applyOps(s, [{ op: 'log', atMs: 300 }, { op: 'log', atMs: 100 }, { op: 'log', atMs: 300 }, { op: 'log', atMs: 200 }])
    expect(s.alertLog).toEqual([100, 200, 300])
    applyOp(s, { op: 'pruneLog', beforeMs: 200 })
    expect(s.alertLog).toEqual([200, 300])
  })

  it('CU-ALERT-36 every operation can be applied twice with the same result (replays after a crash) [REQ-12]', () => {
    const ops: StateOp[] = [
      FIRE,
      { op: 'left', placeId: 'a' },
      { op: 'rearm', placeId: 'a', rearmMs: 77 },
      { op: 'log', atMs: 5 },
      { op: 'pruneLog', beforeMs: 1 },
      { op: 'forget', placeId: 'b' },
    ]
    const once = emptyState()
    applyOps(once, ops)
    const twice = emptyState()
    applyOps(twice, ops)
    applyOps(twice, ops)
    // fire after left resets left: applying the whole list twice ends with the same entry because fire comes first again
    expect(toPersisted(twice)).toEqual(toPersisted(once))
  })

  it('CU-ALERT-37 the persisted shape round-trips, sorted by place id so it is stable [REQ-12]', () => {
    const s = emptyState()
    applyOps(s, [{ ...FIRE, placeId: 'b' } as StateOp, FIRE, { op: 'log', atMs: 9 }])
    const p = toPersisted(s)
    expect(p.fired.map((e) => e.placeId)).toEqual(['a', 'b'])
    expect(p.alertLog).toEqual([9])
    expect(toPersisted(fromPersisted(p))).toEqual(p)
  })
})

describe('alert settings defaults (alerts.md 2.2)', () => {
  it('CU-ALERT-38 the defaults: thirteen layers, highlights only, quiet hours 22:00 to 07:00, no vehicles [REQ-12]', () => {
    expect(DEFAULT_SETTINGS.layerKeys).toEqual([
      'goldsworthy', 'gormley', 'landart', 'artwork', 'prehistoric', 'wells', 'greenman', 'follies', 'trees', 'caves', 'rocks', 'writers', 'ghostsigns',
    ])
    expect(DEFAULT_SETTINGS).toMatchObject({
      highlightsOnly: true,
      onlyUnvisited: true,
      nearness: 'normal',
      buzz: 'vibrate',
      quietHours: { enabled: true, startMin: 1320, endMin: 420 },
      includeVehicles: false,
      units: 'mi',
      showNamesOnLockScreen: true,
      pictures: true,
      autoStopHours: 0,
    })
  })

  it('CU-ALERT-39 a patch overrides only what it names and copies what it keeps [REQ-12]', () => {
    const s = resolveSettings({ nearness: 'wide', quietHours: { enabled: false, startMin: 0, endMin: 0 } })
    expect(s.nearness).toBe('wide')
    expect(s.quietHours.enabled).toBe(false)
    expect(s.highlightsOnly).toBe(true)
    s.layerKeys.push('x')
    expect(DEFAULT_SETTINGS.layerKeys).not.toContain('x')
  })
})
