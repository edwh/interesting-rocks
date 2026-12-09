import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import LicencesList from './LicencesList.vue'

const file = {
  packages: [
    { name: 'leaflet', version: '1.9.4', licence: 'BSD-2-Clause', homepage: 'https://leafletjs.com/', textId: 'b' },
    { name: 'vue', version: '3.5.44', licence: 'MIT', homepage: 'https://vuejs.org/', textId: 'm' },
  ],
  texts: { b: 'BSD two clause text', m: 'MIT licence text' },
}

describe('LicencesList', () => {
  it('CT-LIC-01 one row per part with its version and licence; a row opens and closes its text [REQ-13]', async () => {
    const w = mount(LicencesList, { props: { file, loading: false } })
    const rows = w.findAll('.licence-head')
    expect(rows.map((r) => r.text())).toEqual(['leaflet1.9.4 · BSD-2-Clause', 'vue3.5.44 · MIT'])
    expect(w.find('[data-testid=licence-text]').exists()).toBe(false)
    await w.get('[data-testid=licence-vue]').trigger('click')
    expect(w.get('[data-testid=licence-text]').text()).toBe('MIT licence text')
    expect(w.get('[data-testid=licence-vue]').attributes('aria-expanded')).toBe('true')
    await w.get('[data-testid=licence-leaflet]').trigger('click')
    expect(w.findAll('[data-testid=licence-text]')).toHaveLength(1)
    expect(w.get('[data-testid=licence-text]').text()).toBe('BSD two clause text')
    await w.get('[data-testid=licence-leaflet]').trigger('click')
    expect(w.find('[data-testid=licence-text]').exists()).toBe(false)
  })

  it('CT-LIC-02 says it is loading, and says so when the list cannot be read [REQ-13]', () => {
    expect(mount(LicencesList, { props: { file: null, loading: true } }).get('[role=status]').text()).toBe(t('common.loading'))
    expect(mount(LicencesList, { props: { file: null, loading: false } }).get('[role=alert]').text()).toBe(t('error.unknown'))
  })
})
