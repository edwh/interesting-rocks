import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { context, place } from '~/lib/list/fixtures'
import { buildListModel, rowView } from '~/lib/list/model'
import EmptyState from './EmptyState.vue'
import LayerHeading from './LayerHeading.vue'
import NearChips from './NearChips.vue'
import PlaceRow from './PlaceRow.vue'

describe('PlaceRow', () => {
  const p = place({ id: 'sheep', name: 'Sheepfold at Rydal', layer: 0, place: 'Cumbria', access: 1 })

  it('CT-ROW-01 the accessible name has the place, its layer, the access in words and the visited date [REQ-03][REQ-04]', () => {
    const row = rowView({ ...p, artist: 'Andy Goldsworthy' }, context({ visited: new Map([['sheep', '2026-12-05']]) }), false)
    const w = mount(PlaceRow, { props: { row } })
    const name = w.get('[data-testid=place-row-sheep]').attributes('aria-label') ?? ''
    expect(name).toContain('Sheepfold at Rydal')
    expect(name).toContain('Andy Goldsworthy')
    expect(name).toContain(t('list.access_sr', { label: t('filters.access_limited') }))
    expect(name).toContain('5 Dec 2026')
    expect(w.text()).toContain('Andy Goldsworthy · Cumbria')
    expect(w.text()).toContain(t('list.visited_tag', { date: '5 Dec 2026' }))
  })

  it('CT-ROW-02 the tag is a tick for visited, a star for wanted, the distance in mono, and nothing for none; a click opens the place [REQ-03]', async () => {
    const visited = mount(PlaceRow, { props: { row: rowView(p, context({ visited: new Map([['sheep', '2026-12-05']]) }), false) } })
    expect(visited.find('.tag-visited [data-icon=check]').exists()).toBe(true)
    const wanted = mount(PlaceRow, { props: { row: rowView(p, context({ wanted: new Set(['sheep']) }), false) } })
    expect(wanted.find('.tag-wanted [data-icon=star]').exists()).toBe(true)
    const near = mount(PlaceRow, { props: { row: rowView({ ...p, distM: 644 }, context(), true) } })
    expect(near.get('.tag-distance').text()).toBe('0.4 mi')
    const none = mount(PlaceRow, { props: { row: rowView(p, context(), false) } })
    expect(none.find('.tag').exists()).toBe(false)
    await none.get('button').trigger('click')
    expect(none.emitted('open')).toEqual([['sheep']])
  })
})

describe('LayerHeading and NearChips', () => {
  const items = buildListModel({
    places: [place({ id: 'a', name: 'A', layer: 0 }), place({ id: 'b', name: 'B', layer: 1 })],
    mode: { alert: false, wantedOnly: false, hasSearch: false, hasNear: false }, context: context(), layerOn: (k) => k === 'art', centre: [54, -2.5],
  })

  it('CT-HEAD-01 a heading has its label and a switch named for the layer, and the switch reports its state and toggles [REQ-04]', async () => {
    const heading = items.items[0]
    if (heading?.kind !== 'heading') throw new Error('expected a heading')
    const w = mount(LayerHeading, { props: { heading } })
    const sw = w.get('[role=switch]')
    expect(w.text()).toContain('Andy Goldsworthy · 1')
    expect(sw.attributes('aria-label')).toBe(t('list.layer_switch', { layer: 'Andy Goldsworthy' }))
    expect(sw.attributes('aria-checked')).toBe('true')
    await sw.trigger('click')
    expect(w.emitted('toggle')).toEqual([['art', false]])
  })

  it('CT-HEAD-02 the Nearest first heading has no switch [REQ-04]', () => {
    const nearest = buildListModel({
      places: [{ ...place({ id: 'a', name: 'A', layer: 0 }), distM: 5 }],
      mode: { alert: false, wantedOnly: false, hasSearch: false, hasNear: true }, context: context(), layerOn: () => true, near: [54, -2.5],
    })
    const heading = nearest.items[0]
    if (heading?.kind !== 'heading') throw new Error('expected a heading')
    const w = mount(LayerHeading, { props: { heading } })
    expect(w.text()).toContain(t('list.nearest'))
    expect(w.find('[role=switch]').exists()).toBe(false)
  })

  it('CT-CHIPS-01 each layer in near mode is a chip switch with its count, off ones marked, and a click toggles [REQ-04]', async () => {
    const nearest = buildListModel({
      places: [{ ...place({ id: 'a', name: 'A', layer: 0 }), distM: 5 }, { ...place({ id: 'b', name: 'B', layer: 1 }), distM: 9 }],
      mode: { alert: false, wantedOnly: false, hasSearch: false, hasNear: true }, context: context(), layerOn: (k) => k === 'art', near: [54, -2.5],
    })
    const w = mount(NearChips, { props: { chips: nearest.strip ?? [] } })
    const chips = w.findAll('[role=switch]')
    expect(chips.map((c) => c.attributes('aria-checked'))).toEqual(['true', 'false'])
    expect(chips[1]?.attributes('aria-label')).toBe(t('list.layer_switch', { layer: 'Holy wells' }))
    await chips[1]?.trigger('click')
    expect(w.emitted('toggle')).toEqual([['wells', true]])
  })
})

describe('EmptyState', () => {
  it('CT-EMPTY-01 shows its message as a status and an error as an alert with its button [REQ-03]', async () => {
    const empty = mount(EmptyState, { props: { message: t('list.empty_view') } })
    expect(empty.attributes('role')).toBe('status')
    expect(empty.text()).toBe(t('list.empty_view'))
    expect(empty.find('button').exists()).toBe(false)
    const err = mount(EmptyState, { props: { message: t('list.error'), actionLabel: t('list.retry'), kind: 'error' } })
    expect(err.attributes('role')).toBe('alert')
    await err.get('button').trigger('click')
    expect(err.emitted('action')).toHaveLength(1)
  })
})
