import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t, tn } from '@rocks/core/text'
import StatusBanners from './StatusBanners.vue'

const none = { banners: { userdb_memory: false, pins_failed: false }, notices: { data_needs_newer_app: false } }

describe('StatusBanners', () => {
  it('CT-BANNER-01 nothing shows when nothing is wrong [REQ-05]', () => {
    expect(mount(StatusBanners, { props: none }).findAll('.banner')).toHaveLength(0)
  })

  it('CT-BANNER-02 a user database running in memory says changes will not be kept [REQ-09]', () => {
    const w = mount(StatusBanners, { props: { ...none, banners: { userdb_memory: true, pins_failed: false } } })
    expect(w.get('[data-testid=banner-userdb]').text()).toMatch(/cannot be saved|will not be kept|lost/)
    expect(w.get('[data-testid=banner-userdb]').attributes('role')).toBe('status')
  })

  it('CT-BANNER-03 a places layer that could not load has a Try again button that raises retry-pins [REQ-05]', async () => {
    const w = mount(StatusBanners, { props: { ...none, banners: { userdb_memory: false, pins_failed: true } } })
    expect(w.get('[data-testid=banner-pins]').text()).toContain('could not be loaded')
    await w.get('[data-testid=banner-pins-retry]').trigger('click')
    expect(w.emitted('retry-pins')).toHaveLength(1)
  })

  it('CT-BANNER-04 data that needs a newer app uses the catalogue words and can be closed [REQ-05]', async () => {
    const w = mount(StatusBanners, { props: { ...none, notices: { data_needs_newer_app: true } } })
    expect(w.get('[data-testid=banner-newer-app]').text()).toContain('Update the app to get them.')
    await w.get('[data-testid=banner-newer-app-close]').trigger('click')
    expect(w.find('[data-testid=banner-newer-app]').exists()).toBe(false)
  })

  it('CT-BANNER-05 a newer version the server recommends is one line with Update and Close, and none without it [REQ-26]', async () => {
    expect(mount(StatusBanners, { props: { ...none, newer: null } }).find('[data-testid=banner-update]').exists()).toBe(false)
    const w = mount(StatusBanners, { props: { ...none, newer: '0.9.0' } })
    expect(w.get('[data-testid=banner-update]').text()).toContain('A newer version of Interesting Rocks is available.')
    expect(w.get('[data-testid=banner-update]').attributes('role')).toBe('status')
    await w.get('[data-testid=banner-update-open]').trigger('click')
    await w.get('[data-testid=banner-update-close]').trigger('click')
    expect(w.emitted('update')).toHaveLength(1)
    expect(w.emitted('dismiss-newer')).toHaveLength(1)
  })

  it('CT-BANNER-06 "New on the map" lists the new layers one to a line, says how to turn them on only while one is off, and Close asks for it to be put away [REQ-05]', async () => {
    expect(mount(StatusBanners, { props: { ...none, newLayers: null } }).find('[data-testid=banner-new-layers]').exists()).toBe(false)
    const names = ['Dovecotes, ice houses and lime kilns', 'Bench marks']
    const w = mount(StatusBanners, { props: { ...none, newLayers: { names, off: true } } })
    const note = w.get('[data-testid=banner-new-layers]')
    expect(note.attributes('role')).toBe('status')
    expect(note.get('strong').text()).toBe(t('data.new_layers'))
    expect(note.findAll('li').map((l) => l.text())).toEqual(names)
    expect(note.get('[data-testid=banner-new-layers-off]').text()).toBe('Tap "Filters" to turn on the ones you want.')
    expect(note.text()).toContain(t('map.filters'))
    await note.get('[data-testid=banner-new-layers-close]').trigger('click')
    expect(w.emitted('close-new-layers')).toHaveLength(1)

    await w.setProps({ newLayers: { names: ['Lighthouses'], off: true } })
    expect(w.get('[data-testid=banner-new-layers-off]').text()).toBe(tn('data.new_layers_on', 1))
    await w.setProps({ newLayers: { names, off: false } })
    expect(w.find('[data-testid=banner-new-layers-off]').exists()).toBe(false)
  })

  it('CT-BANNER-07 the thank you for one correction names the place and opens it; while this phone has not got it, it says where it is and has nothing to press but Close [REQ-08][REQ-10]', async () => {
    expect(mount(StatusBanners, { props: { ...none, thanks: null } }).find('[data-testid=banner-thanks]').exists()).toBe(false)
    const one = { places: [{ placeId: 'p-1', name: 'Abbey Tithe Barn' }], here: true, keys: ['r:access'] }
    const w = mount(StatusBanners, { props: { ...none, thanks: one } })
    const note = w.get('[data-testid=banner-thanks]')
    expect(note.attributes('role')).toBe('status')
    expect(note.get('strong').text()).toBe('Thank you')
    expect(note.text()).toContain('What you told us about Abbey Tithe Barn is on the map now.')
    await note.get('[data-testid=banner-thanks-see]').trigger('click')
    expect(w.emitted('see-place')).toEqual([['p-1']])
    await note.get('[data-testid=banner-thanks-close]').trigger('click')
    expect(w.emitted('close-thanks')).toHaveLength(1)

    await w.setProps({ thanks: { ...one, here: false } })
    expect(w.get('[data-testid=banner-thanks]').text()).toContain('is on the map on our website. This app will have it after its next update.')
    expect(w.get('[data-testid=banner-thanks]').findAll('button').map((b) => b.text())).toEqual([t('common.close')])
  })

  it('CT-BANNER-08 with several places the thank you lists each, and each opens its own [REQ-08]', async () => {
    const places = [{ placeId: 'p-1', name: 'Barn' }, { placeId: 'p-2', name: 'Flush bracket' }]
    const w = mount(StatusBanners, { props: { ...none, thanks: { places, here: true, keys: ['a', 'b'] } } })
    expect(w.get('[data-testid=banner-thanks]').text()).toContain('What you told us about these places is on the map now:')
    await w.findAll('[data-testid=banner-thanks] li button')[1]!.trigger('click')
    expect(w.emitted('see-place')).toEqual([['p-2']])
    await w.setProps({ thanks: { places, here: false, keys: ['a', 'b'] } })
    expect(w.findAll('[data-testid=banner-thanks] li').map((l) => l.text())).toEqual(['Barn', 'Flush bracket'])
    expect(w.findAll('[data-testid=banner-thanks] li button')).toHaveLength(0)
  })
})
