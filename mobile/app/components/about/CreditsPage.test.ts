import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { MAP_ATTRIBUTION_HREF } from '@rocks/core/credits'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { makeTestApp } from '~/lib/storeTestkit'
import CreditsPage from './CreditsPage.vue'

const layers = [
  { key: 'art', name: 'Land art', attribution: 'Wikidata contributors', licence: 'CC0', fetched: '2026-12-06' },
  { key: 'stones', name: 'Standing stones', attribution: 'OpenStreetMap contributors', licence: 'ODbL', fetched: null },
]

function page(props: { layers: typeof layers | null; licenceNotice: string | null }) {
  const app = makeTestApp()
  const w = mount(CreditsPage, { props, global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } } })
  return { w, ...app }
}

describe('CreditsPage', () => {
  it('CT-CREDITS-04 credits every layer of the places, and opens links and the website outside the app [REQ-13]', async () => {
    const { w, fakes, services } = page({ layers, licenceNotice: null })
    expect(w.findAll('[data-testid^=credit-layer-]')).toHaveLength(2)
    await w.get(`a[href="${MAP_ATTRIBUTION_HREF}"]`).trigger('click')
    await w.get('[data-testid=credits-source]').trigger('click')
    await flushPromises()
    expect(fakes.links.opened).toEqual([MAP_ATTRIBUTION_HREF, services.config.websiteUrl])
  })

  it('CT-CREDITS-05 before the places are open it says it is loading [REQ-13]', () => {
    const { w } = page({ layers: null, licenceNotice: null })
    expect(w.get('[role=status]').text()).toBe(t('common.loading'))
  })
})
