import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import { context, place } from './fixtures'
import { buildListModel, countLine, emptyText, hiddenMoreText, partialText, rowView, stickyHeadingAt, windowItems } from './model'
import type { HeadingView, RowView } from './model'

const view = { alert: false, wantedOnly: false, hasSearch: false, hasNear: false }
const rowsOf = (items: ReturnType<typeof buildListModel>['items']) => items.filter((i): i is RowView => i.kind === 'row')
const headingsOf = (items: ReturnType<typeof buildListModel>['items']) => items.filter((i): i is HeadingView => i.kind === 'heading')

describe('list rows', () => {
  it('AU-LIST-01 a row has the name, the artist and place, the right tag and a name that says layer, access and the visited date [REQ-03][REQ-04]', () => {
    const p = place({ id: 'a', name: 'Sheepfold at Rydal', layer: 0, place: 'Cumbria', access: 1 })
    const ctx = context({ visited: new Map([['a', '2026-12-05']]) })
    const r = rowView({ ...p, artist: 'Andy Goldsworthy' }, ctx, false)
    expect(r.subtitle).toBe('Andy Goldsworthy · Cumbria')
    expect(r.tagText).toBe(t('list.visited_tag', { date: '5 Dec 2026' }))
    expect(r.accessibleName).toBe(
      ['Sheepfold at Rydal', 'Andy Goldsworthy', t('list.access_sr', { label: t('filters.access_limited') }), t('list.visited_tag', { date: '5 Dec 2026' })].join('. '),
    )
    expect(r.visited).toBe(true)
  })

  it('AU-LIST-02 the tag is visited before wanted before distance, and a distance only shows where the list is by distance [REQ-04][REQ-06]', () => {
    const p = { ...place({ id: 'b', name: 'B', layer: 1, grade: 'I' }), distM: 644 }
    expect(rowView(p, context(), true).tagText).toBe('0.4 mi')
    expect(rowView(p, context(), false).tagText).toBe('')
    expect(rowView(p, context({ wanted: new Set(['b']) }), true).tagText).toBe(t('list.wanted_tag'))
    expect(rowView(p, context({ wanted: new Set(['b']), visited: new Map([['b', '2026-01-02']]) }), true).tag?.kind).toBe('visited')
    expect(rowView(p, context({ units: 'km' }), true).tagText).toBe('640 m')
  })

  it('AU-LIST-03 the second line falls back from place to kind to the layer\'s word for the grade, and is empty with none [REQ-03]', () => {
    expect(rowView(place({ id: 'c', name: 'C', layer: 1, kind: 'Spring' }), context(), false).subtitle).toBe('Spring')
    expect(rowView(place({ id: 'd', name: 'D', layer: 1, grade: 'I' }), context(), false).subtitle).toBe('Grade I listed')
    expect(rowView(place({ id: 'e', name: 'E', layer: 1 }), context(), false).subtitle).toBe('')
  })
})

describe('list model', () => {
  const ps = [
    place({ id: 'w1', name: 'Zed well', layer: 1, lat5: 5400000, lon5: -250000 }),
    place({ id: 'a1', name: 'Arch far', layer: 0, lat5: 5500000, lon5: -250000 }),
    place({ id: 'a2', name: 'Arch near', layer: 0, lat5: 5400100, lon5: -250000 }),
    place({ id: 'w2', name: 'Alpha well', layer: 1, lat5: 5400500, lon5: -250000 }),
  ]

  it('AU-LIST-04 in view the list is under layer headings in manifest order, nearest to the map centre first, each heading with its switch [REQ-03][REQ-04]', () => {
    const m = buildListModel({ places: ps, mode: view, context: context(), layerOn: (k) => k !== 'wells', centre: [54, -2.5] })
    expect(m.mode).toBe('view')
    expect(headingsOf(m.items).map((h) => [h.label, h.on])).toEqual([
      [t('list.layer_n', { layer: 'Andy Goldsworthy', n: '2' }), true],
      [t('list.layer_n', { layer: 'Holy wells', n: '2' }), false],
    ])
    expect(rowsOf(m.items).map((r) => r.id)).toEqual(['a2', 'a1', 'w1', 'w2'])
    expect(m.items[0]?.kind).toBe('heading')
    expect(m.count).toBe(4)
    expect(m.strip).toBeNull()
  })

  it('AU-LIST-05 a search is alphabetical in each layer, in en-GB collation [REQ-04]', () => {
    const m = buildListModel({ places: ps, mode: { ...view, hasSearch: true }, context: context(), layerOn: () => true })
    expect(rowsOf(m.items).map((r) => r.name)).toEqual(['Arch far', 'Arch near', 'Alpha well', 'Zed well'])
  })

  it('AU-LIST-06 near the list is one Nearest first section with distances and a chip for each layer with its count [REQ-04][REQ-06]', () => {
    const withDist = ps.map((p, i) => ({ ...p, distM: (i + 1) * 1000 }))
    const m = buildListModel({ places: withDist, mode: { ...view, hasNear: true }, context: context(), layerOn: (k) => k === 'art', near: [54, -2.5] })
    const heads = headingsOf(m.items)
    expect(heads).toHaveLength(1)
    expect(heads[0]?.label).toBe(t('list.nearest'))
    expect(heads[0]?.on).toBeNull()
    expect(rowsOf(m.items)[0]?.tagText).not.toBe('')
    expect(m.strip?.map((c) => [c.layerKey, c.count, c.on])).toEqual([['art', 2, true], ['wells', 2, false]])
  })

  it('AU-LIST-07 the wishlist has no layer switches and the alert list is given order with distances and no heading [REQ-09][REQ-12]', () => {
    const wanted = buildListModel({ places: ps, mode: { ...view, wantedOnly: true }, context: context(), layerOn: () => true, centre: [54, -2.5] })
    expect(headingsOf(wanted.items).every((h) => h.on === null)).toBe(true)
    const withDist = ps.map((p, i) => ({ ...p, distM: i * 100 + 50 }))
    const alert = buildListModel({ places: withDist, mode: { ...view, alert: true }, context: context(), layerOn: () => true })
    expect(alert.mode).toBe('alert')
    expect(headingsOf(alert.items)).toHaveLength(0)
    expect(rowsOf(alert.items).map((r) => r.id)).toEqual(['w1', 'a1', 'a2', 'w2'])
    expect(rowsOf(alert.items)[0]?.tagText).not.toBe('')
  })

  it('AU-LIST-08 every place is in the list: no layer is starved however many there are [REQ-03]', () => {
    const many = Array.from({ length: 3000 }, (_, i) => place({ id: `m${i}`, name: `M${i}`, layer: i < 2990 ? 0 : 1 }))
    const m = buildListModel({ places: many, mode: view, context: context(), layerOn: () => true, centre: [54, -2.5] })
    expect(m.count).toBe(3000)
    expect(headingsOf(m.items).map((h) => h.count)).toEqual([2990, 10])
  })
})

describe('list words', () => {
  it('AU-LIST-09 the count line takes the first key that fits the mode, with thousands separators and the near distance [REQ-04]', () => {
    const base = { n: 33135, hasNear: false, stepIndex: 5, units: 'mi' as const, nearName: 'PR3 2NX' }
    expect(countLine({ ...base, mode: 'view' })).toBe('33,135 in view')
    expect(countLine({ ...base, mode: 'search', n: 1 })).toBe(t('list.count_match_one'))
    expect(countLine({ ...base, mode: 'search', n: 12 })).toBe('12 matches')
    expect(countLine({ ...base, mode: 'near', hasNear: true, n: 7 })).toBe('7 within 10 miles of PR3 2NX')
    expect(countLine({ ...base, mode: 'wanted', hasNear: true, n: 2 })).toBe('2 on your list within 10 miles')
    expect(countLine({ ...base, mode: 'wanted', n: 5 })).toBe('5 on your list')
    expect(countLine({ ...base, mode: 'search', hasNear: true, n: 1, stepIndex: 0 })).toBe('1 match within 1 mile')
    expect(countLine({ ...base, mode: 'alert', n: 3 })).toBe('3 places near you')
  })

  it('AU-LIST-10 each mode has its own empty message and the hidden-by-filters line has its plural [REQ-04]', () => {
    expect(emptyText('wanted', false)).toBe(t('list.empty_wanted'))
    expect(emptyText('wanted', true)).toBe(t('list.empty_wanted_near'))
    expect(emptyText('near', true)).toBe(t('list.empty_near'))
    expect(emptyText('search', false)).toBe(t('list.empty_search'))
    expect(emptyText('view', false)).toBe(t('list.empty_view'))
    expect(hiddenMoreText(0)).toBe('')
    expect(hiddenMoreText(1)).toBe(t('list.hidden_more_one'))
    expect(hiddenMoreText(1234)).toBe('1,234 more places match but are hidden by your filters.')
    expect(partialText({ truncated: false, places: [1, 2] })).toBe('')
    expect(partialText({ truncated: true, places: new Array(5000) })).toBe('Showing the 5,000 places nearest the middle of the map.')
  })

  it('AU-LIST-10b a place of several parts says how many when nothing else is tagged, and a visited mark wins [REQ-04]', () => {
    const many = { ...place({ id: 'ap', name: 'Another Place', layer: 0 }), count: 100 }
    expect(rowView(many, context(), false).tagText).toBe('100 parts')
    expect(rowView({ ...many, count: 1 }, context(), false).tagText).toBe('')
    expect(rowView(many, context({ wanted: new Set(['ap']) }), false).tagText).toBe(t('list.wanted_tag'))
  })
})

describe('list window', () => {
  const H = { row: 56, heading: 40 }
  const items = [{ kind: 'heading' as const }, ...Array.from({ length: 99 }, () => ({ kind: 'row' as const }))]

  it('AU-LIST-11 only the rows in view and a few beyond are drawn, with spacers that keep the scroll height [REQ-03]', () => {
    const w = windowItems(items, H, 0, 560, 2)
    expect(w.start).toBe(0)
    expect(w.end).toBeLessThan(20)
    expect(w.total).toBe(40 + 99 * 56)
    expect(w.before + w.after).toBeLessThan(w.total)
    const mid = windowItems(items, H, 2000, 560, 2)
    expect(mid.start).toBeGreaterThan(20)
    expect(mid.before + (mid.end - mid.start) * 56 + mid.after).toBe(w.total)
  })

  it('AU-LIST-12 an empty list has an empty window and the sticky heading is the last one at or above the top [REQ-03]', () => {
    expect(windowItems([], H, 0, 500)).toEqual({ start: 0, end: 0, before: 0, after: 0, total: 0 })
    const mixed = [{ kind: 'heading' as const }, { kind: 'row' as const }, { kind: 'row' as const }, { kind: 'heading' as const }, { kind: 'row' as const }]
    expect(stickyHeadingAt(mixed, H, 0)).toBe(0)
    expect(stickyHeadingAt(mixed, H, 40 + 56 * 2 - 1)).toBe(0)
    expect(stickyHeadingAt(mixed, H, 40 + 56 * 2)).toBe(3)
    expect(stickyHeadingAt([], H, 0)).toBe(-1)
  })
})
