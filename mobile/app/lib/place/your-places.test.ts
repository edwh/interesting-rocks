import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { MarkEntry } from './marks'
import { keptLine, yourPlaceRows } from './your-places'

const entry = (id: string, on: string, over: { name?: string; lat5?: number; lon5?: number; layer?: string } = {}): [string, MarkEntry] => [
  id,
  { on, snap: { placeId: id, name: over.name ?? `Name ${id}`, layer: over.layer ?? 'art', lat5: over.lat5 ?? 5400000, lon5: over.lon5 ?? -300000 } },
]
const ctx = {
  present: new Set(['a', 'b', 'c']) as ReadonlySet<string> | null,
  layerName: (k: string) => (k === 'art' ? 'Art' : null),
  placeLine: (id: string) => (id === 'a' ? 'Rydal, Cumbria' : null),
  fix: null as { lat: number; lon: number } | null,
  units: 'mi' as const,
}

describe('yourPlaceRows', () => {
  it('AU-YOURS-01 visited places are newest first, then by name [REQ-09]', () => {
    const rows = yourPlaceRows('visited', new Map([entry('a', '2026-01-02'), entry('b', '2026-03-04'), entry('c', '2026-03-04', { name: 'Aaa' })]), ctx)
    expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'a'])
    expect(rows[0]?.dateText).toBe('4 Mar 2026')
  })

  it('AU-YOURS-02 the list to visit is nearest first with a fix, with the distance; otherwise newest added first [REQ-09]', () => {
    const e = new Map([
      entry('a', '2026-01-01', { lat5: 5400000, lon5: -300000 }),
      entry('b', '2026-02-01', { lat5: 5410000, lon5: -300000 }),
      entry('c', '2026-03-01', { lat5: 5405000, lon5: -300000 }),
    ])
    const near = yourPlaceRows('wanted', e, { ...ctx, fix: { lat: 54.0, lon: -3.0 } })
    expect(near.map((r) => r.id)).toEqual(['a', 'c', 'b'])
    expect(near[0]?.distanceText).not.toBe('')
    expect(near[2]?.distanceM).toBeGreaterThan(near[1]!.distanceM!)
    const byDate = yourPlaceRows('wanted', e, ctx)
    expect(byDate.map((r) => r.id)).toEqual(['c', 'b', 'a'])
    expect(byDate[0]?.distanceText).toBe('')
  })

  it('AU-YOURS-03 a place that left the map shows its saved name and layer and the removed tag; one still there shows its place [REQ-09]', () => {
    const rows = yourPlaceRows('visited', new Map([entry('a', '2026-01-02'), entry('gone', '2026-01-01', { name: 'Lost cairn', layer: 'old' })]), ctx)
    const a = rows.find((r) => r.id === 'a')!
    expect(a).toMatchObject({ removed: false, name: 'Name a', subtitle: 'Art · Rydal, Cumbria' })
    const gone = rows.find((r) => r.id === 'gone')!
    expect(gone).toMatchObject({ removed: true, name: 'Lost cairn', subtitle: t('places.removed') })
  })

  it('AU-YOURS-04 until the map is known nothing is called removed [REQ-09]', () => {
    const rows = yourPlaceRows('visited', new Map([entry('zzz', '2026-01-02')]), { ...ctx, present: null })
    expect(rows[0]?.removed).toBe(false)
    expect(rows[0]?.subtitle).toBe('Art')
  })

  it('AU-YOURS-05 a saved layer the map no longer has is left out of the subtitle, not shown as a key [REQ-09]', () => {
    const rows = yourPlaceRows('visited', new Map([entry('b', '2026-01-02', { layer: 'retired-layer' })]), ctx)
    expect(rows[0]?.subtitle).toBe('')
  })
})

describe('keptLine', () => {
  it('AU-YOURS-06 the line says where the lists are kept: this phone, the account, or waiting for the account [REQ-09]', () => {
    expect(keptLine({ signedIn: false, waiting: false })).toBe(t('places.kept_local'))
    expect(keptLine({ signedIn: false, waiting: true })).toBe(t('places.kept_local'))
    expect(keptLine({ signedIn: true, waiting: false })).toBe(t('places.kept_account'))
    expect(keptLine({ signedIn: true, waiting: true })).toBe(t('places.kept_waiting'))
  })
})
