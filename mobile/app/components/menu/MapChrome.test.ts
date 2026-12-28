import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import MapControls from './MapControls.vue'
import MapPills from './MapPills.vue'
import MapTopBar from './MapTopBar.vue'

const controls = (o: Record<string, unknown> = {}) =>
  mount(MapControls, { props: { filtersCount: 1, listCount: null, locate: 'unasked', chip: '', ...o } })

describe('MapControls', () => {
  it('CT-CONTROLS-01 the Filters button names how many are on and the List button how many are in view [REQ-03][REQ-04]', () => {
    const w = controls({ filtersCount: 2, listCount: 33135 })
    expect(w.get('[data-testid=map-filters]').attributes('aria-label')).toBe(t('map.filters_n', { n: 2 }))
    expect(w.get('[data-testid=map-list]').attributes('aria-label')).toBe('List, 33,135')
    expect(w.get('[data-testid=map-filters]').text()).toContain('2')
    const plain = controls({ filtersCount: 0, listCount: null })
    expect(plain.get('[data-testid=map-filters]').attributes('aria-label')).toBe(t('map.filters'))
    expect(plain.get('[data-testid=map-list]').attributes('aria-label')).toBe(t('map.list'))
    expect(plain.find('.badge').exists()).toBe(false)
  })

  it('CT-CONTROLS-02 each button has its name and raises its own event [REQ-03]', async () => {
    const w = controls()
    expect(w.get('[data-testid=map-zoom-in]').attributes('aria-label')).toBe(t('map.zoom_in'))
    expect(w.get('[data-testid=map-zoom-out]').attributes('aria-label')).toBe(t('map.zoom_out'))
    for (const id of ['map-zoom-in', 'map-zoom-out', 'map-filters', 'map-list', 'map-locate']) await w.get(`[data-testid=${id}]`).trigger('click')
    expect(['zoom-in', 'zoom-out', 'open-filters', 'open-list', 'locate'].map((e) => w.emitted(e)?.length)).toEqual([1, 1, 1, 1, 1])
  })

  it('CT-CONTROLS-03 the Locate button has the name of its state and the accuracy chip shows while following [REQ-06]', () => {
    expect(controls({ locate: 'unasked' }).get('[data-testid=map-locate]').attributes('aria-label')).toBe(t('locate.show'))
    expect(controls({ locate: 'waiting' }).get('[data-testid=map-locate]').attributes('aria-label')).toBe(t('locate.finding'))
    expect(controls({ locate: 'idle' }).get('[data-testid=map-locate]').attributes('aria-label')).toBe(t('locate.follow'))
    const following = controls({ locate: 'following', chip: 'GPS ±12 m' })
    expect(following.get('[data-testid=map-locate]').attributes('aria-label')).toBe(t('locate.stop'))
    expect(following.get('[data-testid=map-accuracy]').text()).toBe('GPS ±12 m')
    expect(controls({ locate: 'denied' }).find('.slash').exists()).toBe(true)
    expect(controls({ locate: 'idle' }).find('.slash').exists()).toBe(false)
    expect(controls().find('[data-testid=map-accuracy]').exists()).toBe(false)
  })
})

describe('MapPills', () => {
  const pills = (o: Record<string, unknown> = {}) =>
    mount(MapPills, { props: { exploring: false, offline: false, searchText: '', empty: false, overviewOff: false, ...o } })

  it('CT-PILLS-01 shows nothing when nothing is true [REQ-03]', () => {
    expect(pills().findAll('.pill, .go')).toHaveLength(0)
  })

  it('CT-PILLS-02 each pill shows its words when true and raises its event [REQ-03]', async () => {
    const w = pills({ exploring: true, offline: true, searchText: 'angel', empty: true, overviewOff: true })
    expect(w.get('[data-testid=map-stop-exploring]').text()).toBe(t('alerts.stop'))
    expect(w.get('[data-testid=map-offline]').text()).toBe(t('map.offline'))
    expect(w.get('[data-testid=map-search-chip]').text()).toContain(t('map.search_chip', { text: 'angel' }))
    expect(w.get('[data-testid=map-empty-hint]').text()).toBe(t('map.empty_hint'))
    // "Loading places" is MapView's, at the bottom of the map, not a pill
    expect(w.find('[data-testid=map-loading]').exists()).toBe(false)
    expect(w.get('[data-testid=map-overview-off]').text()).toBe(t('map.overview_off'))
    await w.get('[data-testid=map-stop-exploring]').trigger('click')
    await w.get('[data-testid=map-offline]').trigger('click')
    await w.get('[data-testid=map-search-chip-clear]').trigger('click')
    await w.get('[data-testid=map-overview-off]').trigger('click')
    expect(['stop-exploring', 'open-offline-info', 'clear-search', 'dismiss-overview'].map((e) => w.emitted(e)?.length)).toEqual([1, 1, 1, 1])
    expect(w.get('[data-testid=map-search-chip-clear]').attributes('aria-label')).toBe(t('map.search_chip_clear'))
  })

  it('CT-PILLS-04 one button in one place: "Start exploring" where the phone can and it is off, "Stop exploring" while it runs; a tap is answered at once by what it is doing, with no second tap [REQ-12]', async () => {
    const w = pills({ canStart: true })
    const start = w.get('[data-testid=map-start-exploring]')
    expect(start.text()).toBe('Start exploring')
    await start.trigger('click')
    expect(w.emitted('start-exploring')).toHaveLength(1)
    await w.setProps({ turning: 'starting' })
    expect([start.text(), start.attributes('disabled')]).toEqual([t('alerts.status.starting'), ''])
    await w.setProps({ turning: null, exploring: true })
    expect(w.find('[data-testid=map-start-exploring]').exists()).toBe(false)
    const stop = w.get('[data-testid=map-stop-exploring]')
    expect(stop.text()).toBe('Stop exploring')
    await stop.trigger('click')
    expect(w.emitted('stop-exploring')).toHaveLength(1)
    await w.setProps({ turning: 'stopping' })
    expect([stop.text(), stop.attributes('disabled')]).toEqual([t('alerts.status.stopping'), ''])
    expect(pills().find('.go').exists()).toBe(false)
  })

  it('CT-PILLS-03 an empty view outside the places\' area says where they are, with a button that asks for them; inside it the ordinary note, with no button [REQ-03]', async () => {
    const far = pills({ empty: true, far: true })
    expect(far.get('[data-testid=map-empty-hint]').text()).toContain(t('map.empty_far'))
    expect(far.get('[data-testid=map-empty-hint]').text()).not.toContain(t('map.empty_hint'))
    expect(far.get('[data-testid=map-empty-far]').text()).toBe(t('map.empty_far_show'))
    await far.get('[data-testid=map-empty-far]').trigger('click')
    expect(far.emitted('show-places')).toHaveLength(1)
    const near = pills({ empty: true, far: false })
    expect(near.get('[data-testid=map-empty-hint]').text()).toBe(t('map.empty_hint'))
    expect(near.find('[data-testid=map-empty-far]').exists()).toBe(false)
    // a view outside the area with places in it (none today, but a layer may have some) shows no note at all
    expect(pills({ empty: false, far: true }).find('[data-testid=map-empty-hint]').exists()).toBe(false)
  })
})

describe('MapTopBar', () => {
  it('CT-TOPBAR-01 the Menu button has its name and raises open-menu, with the field in the slot [REQ-03]', async () => {
    const w = mount(MapTopBar, { slots: { default: '<input data-testid="field" />' } })
    expect(w.get('[data-testid=map-menu]').attributes('aria-label')).toBe(t('menu.open_label'))
    await w.get('[data-testid=map-menu]').trigger('click')
    expect(w.emitted('open-menu')).toHaveLength(1)
    expect(w.find('[data-testid=field]').exists()).toBe(true)
  })
})
