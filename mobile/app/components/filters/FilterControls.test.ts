import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import AccessChecks from './AccessChecks.vue'
import FilterToggles from './FilterToggles.vue'

describe('FilterToggles', () => {
  const props = { highlightsOnly: true, hideVisited: false, wantedOnly: false, wantedCount: 5 }

  it('CT-TOGGLES-01 four switches with their state, the wanted label carrying the size of the list, and a hint each [REQ-04]', () => {
    const w = mount(FilterToggles, { props })
    const sw = w.findAll('[role=switch]')
    expect(sw.map((s) => s.attributes('aria-checked'))).toEqual(['true', 'false', 'false', 'false'])
    expect(w.get('[data-testid=filters-wanted]').text()).toBe(t('filters.wanted_n', { n: 5 }))
    expect(mount(FilterToggles, { props: { ...props, wantedCount: 0 } }).get('[data-testid=filters-wanted]').text()).toBe(t('filters.wanted'))
    expect(w.text()).toContain(t('filters.highlights_hint'))
    expect(w.text()).toContain(t('filters.hide_visited_hint'))
    expect(w.text()).toContain(t('filters.wanted_hint'))
  })

  it('CT-TOGGLES-03 with nothing marked, Hide visited and Want to visit only stay and say there is nothing yet (I-25) [REQ-04][REQ-09]', () => {
    const none = mount(FilterToggles, { props: { ...props, wantedCount: 0, visitedCount: 0 } })
    expect(none.find('[data-testid=filters-hide-visited]').exists()).toBe(true)
    expect(none.find('[data-testid=filters-wanted]').exists()).toBe(true)
    expect(none.get('[data-testid=filters-hide-visited-hint]').text()).toBe(t('filters.hide_visited_none'))
    expect(none.get('[data-testid=filters-wanted-hint]').text()).toBe(t('filters.wanted_none'))
    expect(none.get('[data-testid=filters-visited-hint]').text()).toBe(t('filters.hide_visited_none'))
    expect(mount(FilterToggles, { props: { ...props, visitedCount: 12 } }).get('[data-testid=filters-visited]').text()).toBe(t('filters.visited_n', { n: 12 }))
    const some = mount(FilterToggles, { props: { ...props, visitedCount: 3 } })
    expect(some.get('[data-testid=filters-hide-visited-hint]').text()).toBe(t('filters.hide_visited_hint'))
    expect(some.get('[data-testid=filters-wanted-hint]').text()).toBe(t('filters.wanted_hint'))
  })

  it('CT-TOGGLES-02 each switch raises change with its own key and the opposite value [REQ-04]', async () => {
    const w = mount(FilterToggles, { props })
    await w.get('[data-testid=filters-highlights]').trigger('click')
    await w.get('[data-testid=filters-hide-visited]').trigger('click')
    await w.get('[data-testid=filters-visited]').trigger('click')
    await w.get('[data-testid=filters-wanted]').trigger('click')
    expect(w.emitted('change')).toEqual([
      [{ key: 'highlightsOnly', value: false }],
      [{ key: 'hideVisited', value: true }],
      [{ key: 'visitedOnly', value: true }],
      [{ key: 'wantedOnly', value: true }],
    ])
  })
})

describe('AccessChecks', () => {
  it('CT-ACCESS-01 four native tick boxes including Access not recorded, ticked for what is shown [REQ-04]', () => {
    const w = mount(AccessChecks, { props: { shown: ['open', 'limited', 'gone'] } })
    const boxes = w.findAll('input[type=checkbox]')
    expect(boxes).toHaveLength(4)
    expect(w.text()).toContain(t('filters.access_unknown'))
    expect(w.text()).toContain(t('filters.access_hint'))
    expect(boxes.map((b) => (b.element as HTMLInputElement).checked)).toEqual([true, true, false, true])
  })

  it('CT-ACCESS-02 unticking raises change with the access value and shown false, ticking shown true [REQ-04]', async () => {
    const w = mount(AccessChecks, { props: { shown: ['open', 'limited', 'gone'] } })
    await w.get('[data-testid=filters-access-open-box]').setValue(false)
    await w.get('[data-testid=filters-access-unknown-box]').setValue(true)
    expect(w.emitted('change')).toEqual([[{ access: 'open', shown: false }], [{ access: 'unknown', shown: true }]])
  })
})
