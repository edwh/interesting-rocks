import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { buildCard, buildRemovedCard, distanceChip } from '~/lib/place/card-model'
import type { CardModel, DistanceChip } from '~/lib/place/card-model'
import { makePlaceKit, sampleCard, samplePhoto, SAMPLE_LAYER } from '~/lib/place/testkit'
import type { PlaceKit } from '~/lib/place/testkit'
import PlaceCard from './PlaceCard.vue'

let kit: PlaceKit
let wrappers: VueWrapper[] = []
beforeEach(() => {
  kit = makePlaceKit()
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function model(over: Partial<Parameters<typeof buildCard>[0]> = {}, card = sampleCard()): CardModel {
  return buildCard({
    card,
    layer: SAMPLE_LAYER,
    photoBase: 'https://example.test/',
    visitedOn: null,
    wanted: false,
    currentYear: 2026,
    hiddenByFilters: false,
    online: true,
    ...over,
  })
}

function show(m: CardModel, chip: DistanceChip | null = null, slots: Record<string, string> = {}, hideLabel: string | null = null) {
  const w = mount(PlaceCard, {
    props: { model: m, chip, today: '2026-12-09', hideLabel },
    slots,
    global: { plugins: [kit.pinia], provide: { [SERVICES_KEY as symbol]: kit.services } },
  })
  wrappers.push(w)
  return w
}

describe('PlaceCard', () => {
  it('CT-CARD-01 it shows the facts in order and hides rows with no value [REQ-03]', () => {
    const w = show(model())
    expect(w.findAll('[data-fact]').map((r) => r.attributes('data-fact'))).toEqual(['artist', 'type', 'date', 'access', 'seen', 'grid', 'latlon', 'source'])
    expect(w.get('[data-fact=type] dd').text()).toBe(t('card.fact.type_n', { type: 'Sheepfold', n: 3 }))
    const bare = show(model({}, sampleCard({ detail: { artist: null, year: null, grid: null, src: null, wikidata: null, itemCount: null }, place: { id: 'zz-1', kind: null, seen: null } })))
    expect(bare.findAll('[data-fact]').map((r) => r.attributes('data-fact'))).toEqual(['access', 'seen', 'latlon'])
  })

  it('CT-CARD-02 offline there is a placeholder in place of the photo, the credit still shows, and nothing opens the viewer [REQ-03][REQ-13]', async () => {
    const w = show(model({ online: false }, sampleCard({ photos: [samplePhoto(1)] })))
    expect(w.find('img').exists()).toBe(false)
    expect(w.get('[data-testid=card-photo-offline]').text()).toBe(t('card.photo_offline'))
    expect(w.get('[data-testid=card-credit]').text()).toBe('Photo: Jane Doe, CC BY-SA 2.0, via Geograph')
    expect(w.find('[data-testid=card-photo]').exists()).toBe(false)
  })

  it('CT-CARD-03 online the photo opens the viewer, and the credit links the artist, the licence and the host [REQ-03][REQ-13]', async () => {
    const w = show(model({}, sampleCard({ photos: [samplePhoto(1), samplePhoto(2)] })))
    expect(w.get('img').attributes('src')).toBe('https://example.test/p1.jpg')
    expect(w.get('img').attributes('alt')).toBe(t('card.photo_alt', { name: 'Sheepfold at Rydal', artist: 'Jane Doe' }))
    const links = w.findAll('[data-testid=card-credit] a').map((a) => [a.text(), a.attributes('href')])
    expect(links).toEqual([
      ['Jane Doe', 'https://www.geograph.org.uk/photo/1'],
      ['CC BY-SA 2.0', 'https://creativecommons.org/licenses/by-sa/2.0/'],
      ['Geograph', 'https://www.geograph.org.uk/photo/1'],
    ])
    await w.get('[data-testid=card-photo]').trigger('click')
    expect(w.emitted('open-photos')).toEqual([[0]])
    await w.get('[data-testid=card-credit] a').trigger('click')
    expect(kit.links.opened).toEqual(['https://www.geograph.org.uk/photo/1'])
  })

  it('CT-CARD-04 the hidden-by-filters line shows only when it applies [REQ-03]', () => {
    expect(show(model()).find('[data-testid=card-hidden]').exists()).toBe(false)
    expect(show(model({ hiddenByFilters: true })).get('[data-testid=card-hidden]').text()).toBe(t('card.hidden'))
  })

  it('CT-CARD-05 the buttons raise their events with the place id: before a visit Mark as visited (I-70), Want to visit and Directions, and nothing else [REQ-09]', async () => {
    const w = show(model())
    expect(w.findAll('[data-testid=card-actions] button').map((b) => b.attributes('data-testid'))).toEqual(['card-visit-mark', 'card-want', 'card-directions'])
    await w.get('[data-testid=card-visit-mark]').trigger('click')
    await w.get('[data-testid=card-want]').trigger('click')
    await w.get('[data-testid=card-directions]').trigger('click')
    expect(w.emitted('mark')).toEqual([['wd-q123']])
    expect(w.emitted('want')).toEqual([['wd-q123', true]])
    expect(w.emitted('open-way')).toEqual([['wd-q123']])
  })

  it('CT-CARD-12 once visited: the date, Share, the way back into the visit and Directions; Want to visit only while it is on the list; no Hide [REQ-09]', async () => {
    const done = show(model({ visitedOn: '2026-12-05' }), null, {}, 'Hide sheepfolds')
    expect(done.findAll('[data-testid=card-actions] button').map((b) => b.attributes('data-testid'))).toEqual(['card-visit-done', 'card-visit-share', 'card-visit-more', 'card-directions'])
    expect(done.find('[data-testid=card-hide]').exists()).toBe(false)
    expect(done.get('[data-testid=card-visit-done]').text()).toBe(t('card.visit.done', { date: '5 Dec 2026' }))
    await done.get('[data-testid=card-visit-share]').trigger('click')
    expect(done.emitted('share-visit')).toEqual([['wd-q123']])
    expect(done.get('[data-testid=card-visit-more]').text()).toBe(t('card.visit.more'))
    await done.get('[data-testid=card-visit-more]').trigger('click')
    expect(done.emitted('visit-more')).toEqual([['wd-q123']])
    await done.get('[data-testid=card-visit-done]').trigger('click')
    expect(done.emitted('visit')).toBeUndefined()
    await done.get('[data-testid=card-visit-remove]').trigger('click')
    expect(done.emitted('visit')).toEqual([['wd-q123', '']])
    expect(show(model({ visitedOn: '2026-12-05', wanted: true })).find('[data-testid=card-want]').exists()).toBe(true)
  })

  it('CT-CARD-13 the buttons come before the photo, the words and the facts, so they show without scrolling [REQ-09]', () => {
    const w = show(model({}, sampleCard({ photos: [samplePhoto(1)] })))
    const ids = w.findAll('[data-testid]').map((e) => e.attributes('data-testid'))
    const at = (id: string): number => ids.indexOf(id)
    expect(at('card-visit-mark')).toBeGreaterThan(-1)
    for (const later of ['card-photo', 'card-about', 'card-facts', 'card-data', 'card-links']) expect(at(later), later).toBeGreaterThan(at('card-directions'))
  })

  it('CT-CARD-06 More info is a link, and only for a page the Source row does not link to; Want to visit says it is pressed when on the list [REQ-03]', async () => {
    // the sample's own page is its Wikidata item, which the Source row links to already
    expect(show(model()).find('[data-testid=card-more]').exists()).toBe(false)
    const w = show(model({ wanted: true }, sampleCard({ detail: { url: 'https://example.test/sheepfold' } })))
    expect(w.get('[data-testid=card-more]').text()).toBe(t('card.more'))
    expect(w.get('[data-testid=card-links]').find('[data-testid=card-more]').exists()).toBe(true)
    await w.get('[data-testid=card-more]').trigger('click')
    expect(w.emitted('more')).toEqual([['wd-q123']])
    expect(w.get('[data-testid=card-want]').attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-testid=card-want]').text()).toBe(t('card.want.on'))
    expect(show(model()).get('[data-testid=card-want]').attributes('aria-pressed')).toBe('false')
  })

  it('CT-CARD-07 Directions says how far and which way when there is a fix, and is there without one; it opens Which way? [REQ-06]', async () => {
    const m = model()
    const none = show(m, null)
    expect(none.get('[data-testid=card-directions]').text()).toBe(t('card.dir'))
    const chip = distanceChip({ lat: 54.45117, lon: -3.0 }, { lat5: 5445123, lon5: -299871 }, 'mi')!
    const w = show(m, chip)
    expect(w.get('[data-testid=card-distance]').text()).toBe(chip.label)
    expect(w.get('[data-testid=card-directions]').attributes('aria-label')).toBe(t('card.distance_sr', { distance: chip.text, direction: chip.direction }))
    await w.get('[data-testid=card-directions]').trigger('click')
    expect(w.emitted('open-way')).toEqual([['wd-q123']])
  })

  it('CT-CARD-05b Hide is a link at the end of the card, only with its words, and raises hide with the place id [REQ-04]', async () => {
    expect(show(model()).find('[data-testid=card-hide]').exists()).toBe(false)
    const w = show(model(), null, {}, 'Hide holy wells')
    const hide = w.get('[data-testid=card-links]').get('[data-testid=card-hide]')
    expect(hide.text()).toBe('Hide holy wells')
    await hide.trigger('click')
    expect(w.emitted('hide')).toEqual([['wd-q123']])
  })

  it('CT-CARD-08 a place that left the map shows the removed line and only the two marks; visited, it has nothing to share [REQ-09]', () => {
    const m = buildRemovedCard({ snap: { placeId: 'old-1', name: 'Lost cairn', layer: 'old' }, layerName: 'Old', layerColor: '#000000', layerIcon: 'cairn', visitedOn: null, wanted: false })
    const w = show(m, distanceChip({ lat: 54, lon: -3 }, { lat5: 5400000, lon5: -300000 }, 'mi'))
    expect(w.get('[data-testid=card-removed]').text()).toBe(t('card.removed'))
    for (const id of ['card-directions', 'card-more', 'card-hide']) expect(w.find(`[data-testid=${id}]`).exists()).toBe(false)
    expect(w.find('[data-testid=card-visit-mark]').exists()).toBe(true)
    expect(w.find('[data-testid=card-want]').exists()).toBe(true)
    const was = buildRemovedCard({ snap: { placeId: 'old-1', name: 'Lost cairn', layer: 'old' }, layerName: 'Old', layerColor: '#000000', layerIcon: 'cairn', visitedOn: '2026-10-01', wanted: false })
    expect(show(was).find('[data-testid=card-visit-share]').exists()).toBe(false)
  })

  it('CT-CARD-09 the places for recent visits, Log a visit and your reports are empty slots, and Copy raises the coordinates [REQ-03]', async () => {
    const w = show(model(), null, { community: '<p id="c">community</p>', log: '<button id="l">log</button>', mine: '<p id="m">mine</p>' })
    expect(w.find('#c').exists() && w.find('#l').exists() && w.find('#m').exists()).toBe(true)
    const plain = show(model())
    expect(plain.find('#c').exists()).toBe(false)
    await plain.get('[data-testid=card-copy]').trigger('click')
    expect(plain.emitted('copy-coordinates')).toEqual([['54.45123, -2.99871']])
  })

  it('CT-CARD-11 a Milestone Society record shows its logo, its name, the record\'s number, its copyright with the revision date, and a link to its website that opens in the browser [REQ-13]', async () => {
    const layer = { ...SAMPLE_LAYER, attribution: 'Data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised 22 September 2026).' }
    const w = show(model({ layer }, sampleCard({ place: { id: 'mss-bm-zz_test01', name: 'Boundary marker, A56', kind: 'Boundary marker' }, detail: { url: 'https://www.geograph.org.uk/photo/1' } })))
    const box = w.get('[data-testid=society-credit]')
    expect(box.get('img').attributes('src')).toContain('milestone-society-logo')
    expect(box.text()).toContain('From the records of The Milestone Society')
    expect(box.text()).toContain('Record ZZ_TEST01')
    expect(box.text()).toContain('Data © The Milestone Society, revised 22 September 2026. Used with permission.')
    expect(w.find('[data-testid=card-data]').exists()).toBe(false)
    expect(w.get('[data-testid=card-more]').text()).toBe(t('card.more_geograph'))
    await box.get('a[href="https://www.milestonesociety.co.uk/"]').trigger('click')
    expect(kit.links.opened).toEqual(['https://www.milestonesociety.co.uk/'])
    expect(show(model()).find('[data-testid=society-credit]').exists()).toBe(false)
  })

  it('CT-CARD-10 every button has a name a screen reader can say [REQ-03]', () => {
    const w = show(model({ visitedOn: '2026-12-05' }, sampleCard({ photos: [samplePhoto(1), samplePhoto(2)] })), distanceChip({ lat: 54.45, lon: -3 }, { lat5: 5445123, lon5: -299871 }, 'mi'))
    const nameless = w.findAll('button').filter((b) => (b.attributes('aria-label') ?? b.text()).trim() === '')
    expect(nameless).toHaveLength(0)
  })
})
