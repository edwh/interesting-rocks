import { describe, expect, it } from 'vitest'
import { distanceMetres } from '../geo/distance'
import {
  buildSections, capHint, capSections, listCountKey, listEmptyKey, listLayout, listMode, rowSubtitle, rowTag, type ListRow,
} from './list'

const LAYERS = [{ idx: 0 }, { idx: 1 }, { idx: 2 }]
const R = (id: string, layer: number, name: string, lat5 = 5400000, lon5 = -300000): ListRow => ({ id, layer, name, lat5, lon5 })

describe('listMode (WEB-050)', () => {
  const base = { alert: false, wantedOnly: false, hasSearch: false, hasNear: false }
  it('CU-LIST-01 the mode is the first that applies: wishlist, search, near, view [REQ-04]', () => {
    expect(listMode({ ...base, wantedOnly: true, hasSearch: true, hasNear: true })).toBe('wanted')
    expect(listMode({ ...base, visitedOnly: true, hasSearch: true, hasNear: true })).toBe('visited')
    expect(listLayout({ ...base, visitedOnly: true }).layerSwitches).toBe('none')
    expect(listCountKey('visited', 4, false)).toEqual({ key: 'list.count_visited', n: 4 })
    expect(listEmptyKey('visited', true)).toBe('list.empty_visited_near')
    expect(listMode({ ...base, hasSearch: true, hasNear: true })).toBe('search')
    expect(listMode({ ...base, hasNear: true })).toBe('near')
    expect(listMode(base)).toBe('view')
  })
  it('CU-LIST-02 a list opened from a notification is the alert mode and beats the rest (S-07) [REQ-04]', () => {
    expect(listMode({ ...base, alert: true, wantedOnly: true, hasSearch: true, hasNear: true })).toBe('alert')
  })
})

describe('the count line (WEB-050, S-07)', () => {
  it('CU-LIST-03 each mode has its catalogue key and one gives the singular only for a match [REQ-04]', () => {
    expect(listCountKey('view', 128, false)).toEqual({ key: 'list.count_view', n: 128 })
    expect(listCountKey('near', 12, true)).toEqual({ key: 'list.count_near', n: 12 })
    expect(listCountKey('wanted', 5, false)).toEqual({ key: 'list.count_wanted', n: 5 })
    expect(listCountKey('wanted', 5, true)).toEqual({ key: 'list.count_wanted_near', n: 5 })
    expect(listCountKey('search', 1, false)).toEqual({ key: 'list.count_match_one', n: 1 })
    expect(listCountKey('search', 2, false)).toEqual({ key: 'list.count_match_other', n: 2 })
    expect(listCountKey('search', 1, true)).toEqual({ key: 'list.count_match_near_one', n: 1 })
    expect(listCountKey('search', 0, true)).toEqual({ key: 'list.count_match_near_other', n: 0 })
    expect(listCountKey('alert', 3, false)).toEqual({ key: 'list.alert_head', n: 3 })
  })
  it('CU-LIST-04 each mode has its empty message, the wishlist one depending on a distance (WEB-055) [REQ-04]', () => {
    expect(listEmptyKey('wanted', true)).toBe('list.empty_wanted_near')
    expect(listEmptyKey('wanted', false)).toBe('list.empty_wanted')
    expect(listEmptyKey('near', true)).toBe('list.empty_near')
    expect(listEmptyKey('search', false)).toBe('list.empty_search')
    expect(listEmptyKey('search', true)).toBe('list.empty_search')
    expect(listEmptyKey('view', false)).toBe('list.empty_view')
  })
})

describe('listLayout (WEB-052, WEB-053)', () => {
  it('CU-LIST-05 in view: layers with switches on their headings, nearest to the map centre first [REQ-04]', () => {
    expect(listLayout({ alert: false, wantedOnly: false, hasSearch: false, hasNear: false })).toEqual({
      mode: 'view', sections: 'layers', order: 'centre', layerSwitches: 'headings',
    })
  })
  it('CU-LIST-06 search: layers, alphabetical [REQ-04]', () => {
    expect(listLayout({ alert: false, wantedOnly: false, hasSearch: true, hasNear: false })).toMatchObject({
      mode: 'search', sections: 'layers', order: 'alpha', layerSwitches: 'headings',
    })
  })
  it('CU-LIST-07 near: one section nearest first, with the switches on a strip of chips [REQ-04]', () => {
    expect(listLayout({ alert: false, wantedOnly: false, hasSearch: true, hasNear: true })).toEqual({
      mode: 'search', sections: 'nearest', order: 'distance', layerSwitches: 'strip',
    })
  })
  it('CU-LIST-08 the wishlist has no layer switches, with or without a distance (WEB-016) [REQ-04]', () => {
    expect(listLayout({ alert: false, wantedOnly: true, hasSearch: false, hasNear: false })).toMatchObject({ sections: 'layers', layerSwitches: 'none' })
    expect(listLayout({ alert: false, wantedOnly: true, hasSearch: false, hasNear: true })).toMatchObject({ sections: 'nearest', layerSwitches: 'none' })
  })
  it('CU-LIST-09 alert places keep the order given, in one section, with no switches [REQ-04]', () => {
    expect(listLayout({ alert: true, wantedOnly: false, hasSearch: false, hasNear: false })).toEqual({
      mode: 'alert', sections: 'nearest', order: 'given', layerSwitches: 'none',
    })
  })
})

describe('buildSections', () => {
  const centre = [54, -3] as const
  it('CU-LIST-10 in view: sections follow the manifest order and rows are nearest to the map centre first (WEB-052) [REQ-04]', () => {
    const rows = [
      R('a', 2, 'A', 5400100, -300000), R('b', 0, 'B', 5400500, -300000), R('c', 0, 'C', 5400010, -300000), R('d', 1, 'D', 5400000, -300000),
    ]
    const r = buildSections(rows, listLayout({ alert: false, wantedOnly: false, hasSearch: false, hasNear: false }), { layers: LAYERS, centre })
    expect(r.sections.map((s) => [s.layer, s.count, s.rows.map((x) => x.id)])).toEqual([[0, 2, ['c', 'b']], [1, 1, ['d']], [2, 1, ['a']]])
    expect(r.strip).toBeNull()
  })
  it('CU-LIST-11 search: rows are alphabetical with a fixed English collation, accents and case ignored [REQ-04]', () => {
    const rows = [R('1', 0, 'zebra'), R('2', 0, 'Émile'), R('3', 0, 'apple'), R('4', 0, 'Banana'), R('5', 0, 'emu')]
    const r = buildSections(rows, listLayout({ alert: false, wantedOnly: false, hasSearch: true, hasNear: false }), { layers: LAYERS, centre })
    expect(r.sections[0]?.rows.map((x) => x.name)).toEqual(['apple', 'Banana', 'Émile', 'emu', 'zebra'])
  })
  it('CU-LIST-12 near: one nearest-first section across layers, and a strip of layer chips with their counts (WEB-053) [REQ-04]', () => {
    const rows = [R('a', 2, 'A', 5400300), R('b', 0, 'B', 5400100), R('c', 0, 'C', 5400200), R('d', 1, 'D', 5400400)]
    const r = buildSections(rows, listLayout({ alert: false, wantedOnly: false, hasSearch: false, hasNear: true }), { layers: LAYERS, near: centre })
    expect(r.sections).toHaveLength(1)
    expect(r.sections[0]?.layer).toBeNull()
    expect(r.sections[0]?.rows.map((x) => x.id)).toEqual(['b', 'c', 'a', 'd'])
    expect(r.strip).toEqual([{ layer: 0, count: 2 }, { layer: 1, count: 1 }, { layer: 2, count: 1 }])
    const d = (x: ListRow) => distanceMetres(centre, [x.lat5 / 1e5, x.lon5 / 1e5])
    const ds = r.sections[0]!.rows.map(d)
    expect([...ds].sort((x, y) => x - y)).toEqual(ds)
  })
  it('CU-LIST-13 the wishlist near a place has no strip [REQ-04]', () => {
    const r = buildSections([R('a', 0, 'A')], listLayout({ alert: false, wantedOnly: true, hasSearch: false, hasNear: true }), { layers: LAYERS, near: centre })
    expect(r.strip).toBeNull()
  })
  it('CU-LIST-14 alert places keep the order given [REQ-04]', () => {
    const rows = [R('z', 1, 'Z'), R('a', 0, 'A')]
    const r = buildSections(rows, listLayout({ alert: true, wantedOnly: false, hasSearch: false, hasNear: false }), { layers: LAYERS })
    expect(r.sections[0]?.rows.map((x) => x.id)).toEqual(['z', 'a'])
  })
  it('CU-LIST-15 a layer with no rows has no section, and a layer the manifest does not list goes last [REQ-04]', () => {
    const rows = [R('a', 7, 'A'), R('b', 2, 'B')]
    const r = buildSections(rows, listLayout({ alert: false, wantedOnly: false, hasSearch: false, hasNear: false }), { layers: LAYERS, centre })
    expect(r.sections.map((s) => s.layer)).toEqual([2, 7])
  })
  it('CU-LIST-16 equal distances and equal names break ties on the id, so the order never changes between runs [REQ-04]', () => {
    const rows = [R('b', 0, 'Same'), R('a', 0, 'Same')]
    const r = buildSections(rows, listLayout({ alert: false, wantedOnly: false, hasSearch: true, hasNear: false }), { layers: LAYERS, centre })
    expect(r.sections[0]?.rows.map((x) => x.id)).toEqual(['a', 'b'])
  })
})

describe('the cap (WEB-054, BUG-006)', () => {
  const mk = (n: number, layer: number): ListRow[] => Array.from({ length: n }, (_, i) => R(`${layer}-${i}`, layer, `${layer}-${i}`))
  const sec = (layer: number, n: number) => ({ layer, count: n, rows: mk(n, layer) })
  it('CU-LIST-17 under the cap nothing is cut [REQ-04]', () => {
    const r = capSections([sec(0, 3), sec(1, 4)], 200)
    expect(r).toMatchObject({ shown: 7, total: 7, capped: false })
  })
  it('CU-LIST-18 over the cap no layer is starved: the budget is shared fairly and small layers keep all their rows [REQ-04]', () => {
    const r = capSections([sec(0, 500), sec(1, 500), sec(2, 10)], 200)
    expect(r.sections.map((s) => s.rows.length)).toEqual([95, 95, 10])
    expect(r.shown).toBe(200)
    expect(r.total).toBe(1010)
    expect(r.capped).toBe(true)
    expect(r.sections.map((s) => s.count)).toEqual([500, 500, 10]) // headings still tell the truth
  })
  it('CU-LIST-19 the shares add up to the cap exactly and the leftover goes to the first layers [REQ-04]', () => {
    const r = capSections([sec(0, 50), sec(1, 50), sec(2, 50)], 100)
    expect(r.sections.map((s) => s.rows.length)).toEqual([34, 33, 33])
    expect(r.shown).toBe(100)
  })
  it('CU-LIST-20 every layer gets a row while there is room, rows kept are the first ones in the order [REQ-04]', () => {
    const r = capSections([sec(0, 1000), sec(1, 1), sec(2, 1)], 3)
    expect(r.sections.map((s) => s.rows.length)).toEqual([1, 1, 1])
    expect(r.sections[0]?.rows[0]?.id).toBe('0-0')
  })
  it('CU-LIST-21 a single nearest-first section is simply cut at the cap [REQ-04]', () => {
    const r = capSections([{ layer: null, count: 500, rows: mk(500, 0) }], 200)
    expect(r.sections[0]?.rows).toHaveLength(200)
    expect(r.sections[0]?.rows[199]?.id).toBe('0-199')
  })
  it('CU-LIST-22 the hint for a capped list says what narrows it, which is never "zoom in" for a search or a distance [REQ-04]', () => {
    expect(capHint('near')).toBe('shorten')
    expect(capHint('view')).toBe('zoom')
    expect(capHint('search')).toBe('refine')
    expect(capHint('wanted')).toBe('refine')
    expect(capHint('alert')).toBe('refine')
  })
  it('CU-LIST-23 a cap that is not a positive whole number cuts nothing [REQ-04]', () => {
    expect(capSections([sec(0, 5)], 0).capped).toBe(false)
    expect(capSections([sec(0, 5)], Number.NaN).shown).toBe(5)
  })
})

describe('rows (WEB-051)', () => {
  const layer = { kinds: { II: 'Listed building, Grade II' } }
  it('CU-LIST-24 the second line is artist or writer, then place, else kind, else the layer kind for the grade [REQ-04]', () => {
    expect(rowSubtitle({ artist: 'Gormley', author: null, place: 'Gateshead', kind: 'Sculpture', grade: null }, layer)).toEqual(['Gormley', 'Gateshead'])
    expect(rowSubtitle({ artist: null, author: 'Dickens', place: null, kind: 'House', grade: null }, layer)).toEqual(['Dickens', 'House'])
    expect(rowSubtitle({ artist: 'A', author: 'B', place: null, kind: null, grade: 'II' }, layer)).toEqual(['A', 'Listed building, Grade II'])
    expect(rowSubtitle({ artist: null, author: null, place: null, kind: null, grade: null }, layer)).toEqual([])
  })
  it('CU-LIST-25 the tag is visited, else wanted, else the distance in near mode, else the number of parts [REQ-04]', () => {
    expect(rowTag({ visitedOn: '2026-12-05', wanted: true, distanceM: 400, count: 3 })).toEqual({ kind: 'visited', date: '2026-12-05' })
    expect(rowTag({ visitedOn: null, wanted: true, distanceM: 400, count: 3 })).toEqual({ kind: 'wanted' })
    expect(rowTag({ visitedOn: null, wanted: false, distanceM: 400, count: 3 })).toEqual({ kind: 'distance', metres: 400 })
    expect(rowTag({ visitedOn: null, wanted: false, distanceM: null, count: 3 })).toEqual({ kind: 'parts', n: 3 })
    expect(rowTag({ visitedOn: null, wanted: false, distanceM: null, count: 1 })).toBeNull()
    expect(rowTag({ visitedOn: null, wanted: false, distanceM: null, count: null })).toBeNull()
  })
})
