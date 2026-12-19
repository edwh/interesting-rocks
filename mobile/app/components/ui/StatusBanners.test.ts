import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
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
})
