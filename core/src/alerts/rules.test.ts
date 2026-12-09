import { describe, expect, it } from 'vitest'
import { resolveSettings } from './defaults'
import { alertLayerIndexes, eligible, isQuiet, radiusFor, rankPlaces } from './rules'
import { POLICY } from './policy'
import type { AlertPlace, LayerInfo, MarkKind, MarksView, PointRec } from './types'

const LAYERS: LayerInfo[] = [
  { idx: 0, key: 'wells', name: 'Holy wells', curated: false },
  { idx: 1, key: 'prehistoric', name: 'Prehistoric sites', curated: false },
  { idx: 2, key: 'goldsworthy', name: 'Andy Goldsworthy', curated: true },
  { idx: 3, key: 'plaques', name: 'Plaques', curated: false },
]

function marks(sets: Partial<Record<MarkKind, number[]>> = {}): MarksView {
  return { has: (kind, n) => (sets[kind] ?? []).includes(n) }
}
function rec(over: Partial<PointRec> = {}): PointRec {
  return { n: 1, lat5: 5100000, lon5: -100000, layer: 0, tier: 1, access: 0, approx: false, ...over }
}
const ctx = (patch = {}, m: MarksView = marks()) => {
  const settings = resolveSettings({ layerKeys: ['wells', 'prehistoric', 'goldsworthy'], ...patch })
  return { settings, alertLayers: alertLayerIndexes(settings, LAYERS), marks: m }
}

describe('eligibility (alerts.md 4.5)', () => {
  it('CU-ALERT-90 the alert layers are the chosen keys that exist, as layer indexes [REQ-12]', () => {
    const s = resolveSettings({ layerKeys: ['wells', 'nosuchlayer', 'goldsworthy'] })
    expect([...alertLayerIndexes(s, LAYERS)].sort()).toEqual([0, 2])
  })

  it('CU-ALERT-91 a place in an alert layer at tier 1 is eligible; a layer that is off is not [REQ-12]', () => {
    expect(eligible(rec(), ctx())).toBe(true)
    expect(eligible(rec({ layer: 3 }), ctx())).toBe(false)
  })

  it('CU-ALERT-92 with highlights only, tier 2 is not eligible; with it off it is [REQ-12]', () => {
    expect(eligible(rec({ tier: 2 }), ctx())).toBe(false)
    expect(eligible(rec({ tier: 2 }), ctx({ highlightsOnly: false }))).toBe(true)
  })

  it('CU-ALERT-93 a place that is gone never alerts, even if wanted [REQ-12]', () => {
    expect(eligible(rec({ access: 3 }), ctx())).toBe(false)
    expect(eligible(rec({ access: 3 }), ctx({}, marks({ wanted: [1] })))).toBe(false)
    expect(eligible(rec({ access: 1 }), ctx())).toBe(true)
    expect(eligible(rec({ access: 2 }), ctx())).toBe(true)
  })

  it('CU-ALERT-94 a hidden place never alerts, even if wanted [REQ-12]', () => {
    expect(eligible(rec(), ctx({}, marks({ hidden: [1] })))).toBe(false)
    expect(eligible(rec(), ctx({}, marks({ hidden: [1], wanted: [1] })))).toBe(false)
  })

  it('CU-ALERT-95 a visited place does not alert when only unvisited places are wanted, and does when that is off [REQ-12]', () => {
    expect(eligible(rec(), ctx({}, marks({ visited: [1] })))).toBe(false)
    expect(eligible(rec(), ctx({ onlyUnvisited: false }, marks({ visited: [1] })))).toBe(true)
  })

  it('CU-ALERT-96 a wanted place alerts whatever its layer or tier (D-ALERT-20) [REQ-12]', () => {
    expect(eligible(rec({ layer: 3, tier: 2 }), ctx({}, marks({ wanted: [1] })))).toBe(true)
  })

  it('CU-ALERT-97 wanted and visited is excluded only while onlyUnvisited is true [REQ-12]', () => {
    const m = marks({ wanted: [1], visited: [1] })
    expect(eligible(rec({ layer: 3 }), ctx({}, m))).toBe(false)
    expect(eligible(rec({ layer: 3 }), ctx({ onlyUnvisited: false }, m))).toBe(true)
  })
})

describe('radius (alerts.md 4.6)', () => {
  const r = (layerKey: string, nearness: 'close' | 'normal' | 'wide', approx = false) => radiusFor(layerKey, nearness, approx, POLICY)

  it('CU-ALERT-100 ordinary layers: 75, 100 and 150 metres [REQ-12]', () => {
    expect([r('wells', 'close'), r('wells', 'normal'), r('wells', 'wide')]).toEqual([75, 100, 150])
  })

  it('CU-ALERT-101 large-site layers: 110, 150 and 225 metres, for each of the four layers [REQ-12]', () => {
    for (const key of ['prehistoric', 'follies', 'trees', 'caves']) {
      expect([r(key, 'close'), r(key, 'normal'), r(key, 'wide')], key).toEqual([110, 150, 225])
    }
  })

  it('CU-ALERT-102 an approximate place adds 100 metres, and the biggest radius is 325 [REQ-12]', () => {
    expect(r('wells', 'normal', true)).toBe(200)
    expect(r('prehistoric', 'wide', true)).toBe(325)
  })
})

describe('quiet hours (alerts.md 4.8 rule Q)', () => {
  const at = (h: number, m: number) => Date.UTC(2026, 5, 14, h, m, 0)
  const qh = { enabled: true, startMin: 1320, endMin: 420 }

  it('CU-ALERT-103 across midnight: 21:59 is not quiet, 22:00 is, 06:59 is, 07:00 is not [REQ-12]', () => {
    expect(isQuiet(at(21, 59), 0, qh)).toBe(false)
    expect(isQuiet(at(22, 0), 0, qh)).toBe(true)
    expect(isQuiet(at(23, 59), 0, qh)).toBe(true)
    expect(isQuiet(at(0, 0), 0, qh)).toBe(true)
    expect(isQuiet(at(6, 59), 0, qh)).toBe(true)
    expect(isQuiet(at(7, 0), 0, qh)).toBe(false)
  })

  it('CU-ALERT-104 the zone offset moves the hours: 21:00 UTC at +60 is 22:00 local [REQ-12]', () => {
    expect(isQuiet(at(21, 0), 60, qh)).toBe(true)
    expect(isQuiet(at(20, 59), 60, qh)).toBe(false)
    expect(isQuiet(at(6, 30), 60, qh)).toBe(false) // 07:30 local
    expect(isQuiet(at(3, 0), -300, qh)).toBe(true) // 03:00 UTC at five hours behind is 22:00 the day before
  })

  it('CU-ALERT-105 a window inside one day: start before end [REQ-12]', () => {
    const day = { enabled: true, startMin: 780, endMin: 840 } // 13:00 to 14:00
    expect(isQuiet(at(12, 59), 0, day)).toBe(false)
    expect(isQuiet(at(13, 0), 0, day)).toBe(true)
    expect(isQuiet(at(13, 59), 0, day)).toBe(true)
    expect(isQuiet(at(14, 0), 0, day)).toBe(false)
  })

  it('CU-ALERT-106 disabled, or start equal to end, is never quiet [REQ-12]', () => {
    expect(isQuiet(at(23, 0), 0, { enabled: false, startMin: 1320, endMin: 420 })).toBe(false)
    expect(isQuiet(at(23, 0), 0, { enabled: true, startMin: 600, endMin: 600 })).toBe(false)
  })

  it('CU-ALERT-107 a time before 1970 with a zone offset still lands in 0 to 1439 [REQ-12]', () => {
    expect(isQuiet(-60000, 0, qh)).toBe(true) // 23:59 on 31 December 1969
    expect(isQuiet(-60000 * 600, 0, qh)).toBe(false) // 14:00
  })
})

describe('ranking (alerts.md 4.4 step 15)', () => {
  const p = (id: string, over: Partial<AlertPlace> & { n?: number; tier?: number; curated?: boolean } = {}) => ({
    place: { placeId: id, name: id, layerKey: 'wells', layerName: 'Holy wells', kind: null, distanceM: 50, bearingDeg: 0, lat5: 0, lon5: 0, wanted: false, approx: false, ...over } as AlertPlace,
    n: over.n ?? 1,
    tier: over.tier ?? 1,
    curated: over.curated ?? false,
  })
  const order = (xs: ReturnType<typeof p>[]) => rankPlaces(xs).map((x) => x.place.placeId)

  it('CU-ALERT-108 wanted first, then a curated layer, then tier 1, then nearer, then the lower row number [REQ-12]', () => {
    const list = [
      p('near-tier2', { distanceM: 10, tier: 2, n: 1 }),
      p('far-tier1', { distanceM: 90, n: 2 }),
      p('curated', { distanceM: 80, curated: true, n: 3, tier: 2 }),
      p('wanted', { distanceM: 99, wanted: true, n: 4, tier: 2 }),
      p('near-tier1', { distanceM: 20, n: 5 }),
    ]
    expect(order(list)).toEqual(['wanted', 'curated', 'near-tier1', 'far-tier1', 'near-tier2'])
  })

  it('CU-ALERT-109 equal in everything but the row number: the lower n goes first [REQ-12]', () => {
    expect(order([p('b', { n: 9 }), p('a', { n: 4 })])).toEqual(['a', 'b'])
  })

  it('CU-ALERT-110 ranking does not change the list it is given [REQ-12]', () => {
    const list = [p('b', { n: 9 }), p('a', { n: 4 })]
    rankPlaces(list)
    expect(list.map((x) => x.place.placeId)).toEqual(['b', 'a'])
  })
})
