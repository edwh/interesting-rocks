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

  it('CT-CREDITS-04 every source named in a layer\'s source column appears on the page, for every layer of the places [REQ-13]', async () => {
    // The layers as the data build writes them (scripts/layers.config.json is the list the places database is made
    // from; its `source` column becomes the layers table's). Vitest runs in mobile/; fs is typed here by hand.
    const fs = (await import('node:fs')) as unknown as { readFileSync(p: string, enc: 'utf8'): string }
    const config = JSON.parse(fs.readFileSync('../scripts/layers.config.json', 'utf8')) as {
      key: string
      name: string
      attribution: string
      licence: string
      source: string
    }[]
    expect(config.length).toBeGreaterThan(10)
    const w = mount(CreditsView, { props: { credits: buildCredits({ layers: config }, []) } })
    for (const l of config) {
      expect(l.source.trim(), l.key).not.toBe('')
      const row = w.get(`[data-testid=credit-layer-${l.key}]`)
      expect(row.text(), l.key).toContain(t('credits.source_line', { source: l.source }))
      // each named source, one by one, as the column separates them
      for (const name of l.source.split(/[;,]/).map((s) => s.trim()).filter(Boolean)) expect(row.text(), `${l.key}: ${name}`).toContain(name)
    }
    expect(w.text()).toContain('sheepfoldscumbria.co.uk')
  })

  it('CT-CREDITS-06 with the Milestone Society\'s records in the places, the page thanks it before the layers: logo, words, copyright with the revision dates, and a link to its website; without them it has no such part [REQ-13]', async () => {
    expect(mount(CreditsView, { props: { credits: credits() } }).find('[data-testid=credits-society]').exists()).toBe(false)
    const society = {
      key: 'milestones', name: 'Milestones', licence: 'By permission',
      attribution: 'Milestone data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised between 1 September 2024 and 17 November 2026).',
    }
    const w = mount(CreditsView, { props: { credits: buildCredits({ ...manifest, layers: [...manifest.layers, society] }, []) } })
    const part = w.get('[data-testid=credits-society]')
    expect(part.get('h2').text()).toBe('With thanks to The Milestone Society')
    expect(part.find('img').exists()).toBe(true)
    expect(part.text()).toContain('Data © The Milestone Society, revised between 1 September 2024 and 17 November 2026. Used with permission.')
    expect(part.text()).toContain('Registered charity 1105688.')
    await part.get('a').trigger('click')
    expect(w.emitted('open-link')).toEqual([['https://www.milestonesociety.co.uk/']])
    expect(w.html().indexOf('credits-society')).toBeLessThan(w.html().indexOf('credit-layer-goldsworthy'))
  })

  it('CT-CREDITS-05 a layer with no source line shows no empty Sources line [REQ-13]', () => {
    const w = mount(CreditsView, { props: { credits: credits() } })
    expect(w.get('[data-testid=credit-layer-osm]').find('[data-testid=credit-source]').exists()).toBe(false)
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
