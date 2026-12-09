import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { buildCredits, MAP_ATTRIBUTION_HREF, OVERVIEW_MAP_CREDIT } from '@rocks/core/credits'
import { fmtDate } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import CreditsView from './CreditsView.vue'

const manifest = {
  layers: [
    { key: 'goldsworthy', name: 'Goldsworthy', attribution: 'Wikidata contributors', licence: 'CC0', fetched: '2026-12-06' },
    { key: 'listed', name: 'Listed buildings', attribution: 'Historic England', licence: 'Open Government Licence v3.0', fetched: null },
    { key: 'osm', name: 'Standing stones', attribution: 'OpenStreetMap contributors', licence: 'ODbL' },
  ],
  dataLicences: [{ name: 'Open Database Licence 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' }],
  licenceNotice: 'This database combines records under several licences.',
}

function credits() {
  return buildCredits(manifest, [])
}

describe('CreditsView', () => {
  it('CT-CREDITS-01 every layer is listed with its attribution, licence and fetch date, whether on or off [REQ-13]', () => {
    const w = mount(CreditsView, { props: { credits: credits() } })
    const rows = w.findAll('[data-testid^=credit-layer-]')
    expect(rows.map((r) => r.attributes('data-testid'))).toEqual(['credit-layer-goldsworthy', 'credit-layer-listed', 'credit-layer-osm'])
    expect(rows[0]?.text()).toContain(t('credits.layer_line', { layer: 'Goldsworthy', attribution: 'Wikidata contributors' }))
    expect(rows[0]?.text()).toContain('CC0')
    expect(rows[0]?.text()).toContain(t('credits.fetched', { date: fmtDate('2026-12-06', 'long') }))
    expect(rows[1]?.text()).toContain('Open Government Licence v3.0')
    expect(rows[1]?.text()).not.toContain(t('credits.fetched', { date: '' }).trim())
    expect(w.text()).toContain(manifest.licenceNotice)
  })

  it('CT-CREDITS-02 the place data, photo, map and search credits are all there [REQ-13]', () => {
    const w = mount(CreditsView, { props: { credits: credits() } })
    for (const key of [
      'credits.places_head',
      'credits.places_body',
      'credits.photos_head',
      'credits.photos_body',
      'credits.map_head',
      'credits.map_body',
      'credits.search_head',
      'credits.search_body',
    ] as const) {
      expect(w.text()).toContain(t(key))
    }
    expect(w.text()).toContain(OVERVIEW_MAP_CREDIT)
    expect(w.find(`a[href="${MAP_ATTRIBUTION_HREF}"]`).exists()).toBe(true)
  })

  it('CT-CREDITS-03 licence links and the source row raise events instead of leaving the app themselves [REQ-13]', async () => {
    const w = mount(CreditsView, { props: { credits: credits() } })
    await w.get('[data-testid=credit-layer-osm] a').trigger('click')
    await w.get(`a[href="${MAP_ATTRIBUTION_HREF}"]`).trigger('click')
    await w.get('[data-testid=credits-source]').trigger('click')
    expect(w.emitted('open-link')).toEqual([['https://opendatacommons.org/licenses/odbl/1-0/'], [MAP_ATTRIBUTION_HREF]])
    expect(w.emitted('open-source')).toHaveLength(1)
  })
})
