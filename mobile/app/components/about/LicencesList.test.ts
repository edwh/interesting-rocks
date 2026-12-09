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

  it('CT-LIC-03 a native library shows its holder and the parts it covers; Play services says it is not open source and links its terms (I-13) [REQ-13]', async () => {
    const native = {
      packages: [
        {
          name: 'AndroidX (Android Jetpack)',
          version: '',
          licence: 'Apache-2.0',
          homepage: 'https://developer.android.com/jetpack/androidx',
          textId: 'a',
          holder: 'The Android Open Source Project',
          parts: ['androidx.core:core 1.17.0', 'androidx.webkit:webkit 1.14.0'],
        },
        {
          name: 'Google Play services',
          version: '',
          licence: 'Android Software Development Kit License',
          homepage: 'https://developer.android.com/studio/terms',
          textId: 'g',
          holder: 'Google LLC',
          parts: ['com.google.android.gms:play-services-location 21.3.0'],
          terms: 'I-13',
        },
      ],
      texts: { a: 'Apache text', g: 'Google Play services is not open source.' },
    }
    const w = mount(LicencesList, { props: { file: native, loading: false } })
    const heads = w.findAll('.licence-head').map((r) => r.text())
    // No empty version before the licence.
    expect(heads[0]).toBe('AndroidX (Android Jetpack)Apache-2.0')
    expect(heads[1]).toContain(t('licences.terms'))
    await w.get('[data-testid="licence-AndroidX (Android Jetpack)"]').trigger('click')
    expect(w.text()).toContain(t('licences.holder', { holder: 'The Android Open Source Project' }))
    expect(w.findAll('[data-testid=licence-parts] li').map((li) => li.text())).toEqual(['androidx.core:core 1.17.0', 'androidx.webkit:webkit 1.14.0'])
    await w.get('[data-testid="licence-Google Play services"]').trigger('click')
    expect(w.get('[data-testid=licence-text]').text()).toBe('Google Play services is not open source.')
    await w.get('[data-testid=licence-link]').trigger('click')
    expect(w.emitted('open-link')).toEqual([['https://developer.android.com/studio/terms']])
  })

  it('CT-LIC-04 a row of the advertising kit says it is only in the Android versions with Google\'s advertisements (I-38) [REQ-13][REQ-18]', () => {
    const kit = {
      packages: [
        { name: "Google Mobile Ads and Google's consent kit", version: '', licence: 'Android Software Development Kit License', homepage: 'https://developer.android.com/studio/terms', textId: 'g', terms: 'I-38', ads: true },
        { name: 'vue', version: '3.5.44', licence: 'MIT', homepage: 'https://vuejs.org/', textId: 'm' },
      ],
      texts: { g: 'Google Mobile Ads and Google\'s consent kit are not open source.', m: 'MIT licence text' },
    }
    const w = mount(LicencesList, { props: { file: kit, loading: false } })
    const only = w.findAll('[data-testid=licence-ads-only]')
    expect(only).toHaveLength(1)
    expect(only[0]!.text()).toBe(t('licences.ads_only'))
    expect(w.get('[data-testid="licence-Google Mobile Ads and Google\'s consent kit"]').text()).toContain(t('licences.terms'))
  })

  it('CT-LIC-02 says it is loading, and says so when the list cannot be read [REQ-13]', () => {
    expect(mount(LicencesList, { props: { file: null, loading: true } }).get('[role=status]').text()).toBe(t('common.loading'))
    expect(mount(LicencesList, { props: { file: null, loading: false } }).get('[role=alert]').text()).toBe(t('error.unknown'))
  })
})
