import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { keptLine } from '~/lib/place/your-places'
import type { YourList, YourPlaceRow } from '~/lib/place/your-places'
import YourPlaces from './YourPlaces.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const row = (id: string, over: Partial<YourPlaceRow> = {}): YourPlaceRow => ({
  id, name: `Name ${id}`, layerKey: 'art', dateText: '5 Dec 2026', subtitle: 'Art · Rydal', removed: false, distanceM: null, distanceText: '', ...over,
})

function show(o: { tab?: YourList; visited?: YourPlaceRow[]; wanted?: YourPlaceRow[]; kept?: string } = {}) {
  const w = mount(YourPlaces, {
    props: { tab: o.tab ?? 'visited', visited: o.visited ?? [], wanted: o.wanted ?? [], kept: o.kept ?? keptLine({ signedIn: false, waiting: false }) },
    attachTo: document.body,
  })
  wrappers.push(w)
  return w
}

describe('YourPlaces', () => {
  it('CT-YOURS-01 both tabs show their counts, and the right empty message for the tab that is open [REQ-09]', () => {
    const w = show({ visited: [], wanted: [] })
    expect(w.get('[data-testid=places-tab-visited]').text()).toBe(t('places.tab_visited', { n: 0 }))
    expect(w.get('[data-testid=places-tab-wanted]').text()).toBe(t('places.tab_wanted', { n: 0 }))
    expect(w.get('[data-testid=places-empty]').text()).toBe(t('places.empty_visited'))
    const wanted = show({ tab: 'wanted' })
    expect(wanted.get('[data-testid=places-empty]').text()).toBe(t('places.empty_wanted'))
    const full = show({ visited: [row('a'), row('b')], wanted: [row('c')] })
    expect(full.get('[data-testid=places-tab-visited]').text()).toBe(t('places.tab_visited', { n: 2 }))
    expect(full.get('[data-testid=places-tab-wanted]').text()).toBe(t('places.tab_wanted', { n: 1 }))
    expect(full.find('[data-testid=places-empty]').exists()).toBe(false)
  })

  it('CT-YOURS-02 the kept-where line says this phone when signed out, the account when signed in, and waiting when it is [REQ-09]', () => {
    expect(show().get('[data-testid=places-kept]').text()).toBe(t('places.kept_local'))
    expect(show({ kept: keptLine({ signedIn: true, waiting: false }) }).get('[data-testid=places-kept]').text()).toBe(t('places.kept_account'))
    expect(show({ kept: keptLine({ signedIn: true, waiting: true }) }).get('[data-testid=places-kept]').text()).toBe(t('places.kept_waiting'))
  })

  it('CT-YOURS-03 rows show the name, the layer and place, the date and a distance, and a tap opens the place [REQ-09]', async () => {
    const w = show({ visited: [row('a', { distanceText: '420 yd' })] })
    const r = w.get('[data-testid=places-row-a]')
    expect(r.text()).toContain('Name a')
    expect(r.text()).toContain('Art · Rydal')
    expect(r.text()).toContain('5 Dec 2026')
    expect(r.text()).toContain('420 yd')
    await r.trigger('click')
    expect(w.emitted('open-place')).toEqual([['a']])
  })

  it('CT-YOURS-04 a place that left the map still has its row, tagged, and can be opened [REQ-09]', async () => {
    const w = show({ visited: [row('gone', { removed: true, subtitle: t('places.removed') })] })
    const r = w.get('[data-testid=places-row-gone]')
    expect(r.attributes('data-removed')).toBe('true')
    expect(r.text()).toContain(t('places.removed'))
    await r.trigger('click')
    expect(w.emitted('open-place')).toEqual([['gone']])
  })

  it('CT-YOURS-05 the tabs raise tab; Show on the map is only on the list to visit; the GPX button raises the open tab [REQ-09]', async () => {
    const v = show({ visited: [row('a')], wanted: [row('b')] })
    expect(v.find('[data-testid=places-show-map]').exists()).toBe(false)
    await v.get('[data-testid=places-tab-wanted]').trigger('click')
    expect(v.emitted('tab')).toEqual([['wanted']])
    await v.get('[data-testid=places-gpx]').trigger('click')
    expect(v.emitted('share-gpx')).toEqual([['visited']])
    const w = show({ tab: 'wanted', wanted: [row('b')] })
    await w.get('[data-testid=places-show-map]').trigger('click')
    await w.get('[data-testid=places-gpx]').trigger('click')
    expect(w.emitted('show-on-map')).toHaveLength(1)
    expect(w.emitted('share-gpx')).toEqual([['wanted']])
    await w.get('[data-testid=route-back]').trigger('click')
    expect(w.emitted('back')).toHaveLength(1)
  })

  it('CT-YOURS-06 with nothing in the open list the map and GPX buttons are off; the tabs are a tablist with the open one selected [REQ-09]', () => {
    const w = show({ tab: 'wanted' })
    expect(w.get('[data-testid=places-show-map]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid=places-gpx]').attributes('disabled')).toBeDefined()
    expect(w.find('[role=tablist]').exists()).toBe(true)
    expect(w.get('[data-testid=places-tab-wanted]').attributes('aria-selected')).toBe('true')
    expect(w.get('[data-testid=places-tab-visited]').attributes('aria-selected')).toBe('false')
  })
})
