import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { PlaceCard } from '@rocks/core/ports'
import { buildCard, buildRemovedCard, distanceChip } from './card-model'
import type { CardLayer } from './card-model'

const layer: CardLayer = {
  key: 'sheepfolds',
  name: 'Sheepfolds',
  icon: 'fold',
  color: '#eb6834',
  attribution: 'Wikidata (CC0); © OpenStreetMap contributors (ODbL)',
  licence: 'CC0, ODbL',
  kinds: { a: 'Stone sheepfold' },
  urlPrefixes: { 'wd-': 'https://www.wikidata.org/wiki/' },
}

function card(over: { place?: Partial<PlaceCard['place']>; detail?: Partial<PlaceCard['detail']>; photos?: PlaceCard['photos'] } = {}): PlaceCard {
  return {
    place: {
      n: 7, id: 'wd-q123', layer: 1, tier: 1, access: 0, approx: 0, photos: 0, lat5: 5445123, lon5: -299871,
      name: 'Sheepfold at Rydal', kind: 'Sheepfold', grade: null, place: 'Rydal, Cumbria', seen: '2025-05-05',
      ...over.place,
    },
    detail: {
      groupName: 'Andy Goldsworthy', artist: 'Andy Goldsworthy', author: null, region: 'Cumbria', year: '1997',
      about: 'A ring of stones.', note: 'Check before you go.', url: null, grid: 'NY 36556 06226',
      wikidata: 'Q123', src: 'osm node 99', seenBy: null, itemCount: 3,
      ...over.detail,
    },
    photos: over.photos ?? [],
  }
}

const base = { layer, photoBase: 'https://example.test/', visitedOn: null, wanted: false, currentYear: 2026, hiddenByFilters: false, online: true }
const photo = (n: number, over: Partial<PlaceCard['photos'][number]> = {}): PlaceCard['photos'][number] => ({
  pos: n, src: `p${n}.jpg`, page: `https://www.geograph.org.uk/photo/${n}`, licence: 'CC BY-SA 2.0', artist: 'Jane Doe', title: null, date: null, ...over,
})

describe('buildCard', () => {
  it('AU-CARD-01 the facts come in the website order, each only when it has a value [REQ-03]', () => {
    const m = buildCard({ ...base, card: card() })
    expect(m.facts.map((f) => f.key)).toEqual(['artist', 'type', 'date', 'access', 'seen', 'grid', 'latlon', 'source'])
    expect(m.facts.map((f) => f.label)).toEqual([
      t('card.fact.artist'), t('card.fact.type'), t('card.fact.date'), t('card.fact.access'), t('card.fact.seen'),
      t('card.fact.grid'), t('card.fact.latlon'), t('card.fact.source'),
    ])
    const bare = buildCard({
      ...base,
      card: card({ detail: { artist: null, year: null, grid: null, src: null, wikidata: null, itemCount: null }, place: { id: 'zz-1', kind: null, seen: null } }),
    })
    expect(bare.facts.map((f) => f.key)).toEqual(['access', 'seen', 'latlon'])
    const full = buildCard({ ...base, card: card({ detail: { author: 'Wainwright' } }) })
    expect(full.facts.map((f) => f.key).slice(0, 3)).toEqual(['artist', 'author', 'type'])
  })

  it('AU-CARD-02 type shows its count, access its label, and the position its digits, with approx marked [REQ-03]', () => {
    const m = buildCard({ ...base, card: card({ place: { access: 2, approx: 1 } }) })
    const by = Object.fromEntries(m.facts.map((f) => [f.key, f.value]))
    expect(by.type).toEqual({ type: 'text', text: t('card.fact.type_n', { type: 'Sheepfold', n: 3 }) })
    expect(by.access).toEqual({ type: 'text', text: t('filters.access_unknown') })
    expect(by.latlon).toEqual({ type: 'coords', text: t('card.fact.approx', { coords: '54.45123, -2.99871' }), copy: '54.45123, -2.99871' })
    const exact = buildCard({ ...base, card: card() })
    expect(exact.facts.find((f) => f.key === 'latlon')?.value).toEqual({ type: 'coords', text: '54.45123, -2.99871', copy: '54.45123, -2.99871' })
  })

  it('AU-CARD-03 the last seen row says whose evidence it is, and marks old evidence [REQ-03]', () => {
    const mine = buildCard({ ...base, visitedOn: '2026-12-05', card: card() })
    expect(mine.facts.find((f) => f.key === 'seen')?.value).toMatchObject({ type: 'seen', text: t('card.seen.you', { date: '5 Dec 2026' }), stale: false })
    const old = buildCard({ ...base, card: card({ place: { seen: '2015-03-01' } }) })
    expect(old.facts.find((f) => f.key === 'seen')?.value).toMatchObject({ stale: true, staleText: t('card.seen.stale') })
    const none = buildCard({ ...base, card: card({ place: { seen: null } }) })
    expect(none.facts.find((f) => f.key === 'seen')?.value).toMatchObject({ text: t('card.seen.none'), stale: false })
    const photoSeen = buildCard({
      ...base,
      card: card({ place: { seen: '2024-06-02' }, detail: { seenBy: 'photo' }, photos: [photo(1, { date: '2024-06-02', artist: 'Photo by Sam Lee' })] }),
    })
    expect(photoSeen.facts.find((f) => f.key === 'seen')?.value).toMatchObject({
      text: t('card.seen.photo', { date: '2 Jun 2024', who: 'Sam Lee' }),
      link: { href: 'https://www.geograph.org.uk/photo/1', text: t('card.seen.photo_link') },
    })
  })

  it('AU-CARD-03b an OpenStreetMap survey date links to the OpenStreetMap object it came from (WEB-075) [REQ-03][REQ-13]', () => {
    const m = buildCard({ ...base, card: card({ place: { seen: '2025-05-03' }, detail: { seenBy: 'osm node 12805138913' } }) })
    expect(m.facts.find((f) => f.key === 'seen')?.value).toMatchObject({
      text: t('card.seen.osm', { date: '3 May 2025' }),
      link: { href: 'https://www.openstreetmap.org/node/12805138913', text: t('card.seen.osm_link') },
    })
  })

  it('AU-CARD-04 sources are links, repeats collapse with a count, and nothing leaks [REQ-03][REQ-13]', () => {
    const m = buildCard({ ...base, card: card({ detail: { src: 'osm node 99; osm way 5; wikidata Q123', wikidata: 'Q123' } }) })
    const src = m.facts.find((f) => f.key === 'source')?.value
    expect(src).toEqual({
      type: 'sources',
      items: [
        { text: t('card.src.wikidata', { id: 'Q123' }), href: 'https://www.wikidata.org/wiki/Q123' },
        { text: t('card.src.repeat', { label: t('card.src.osm'), n: 2 }), href: 'https://www.openstreetmap.org/node/99' },
      ],
    })
  })

  it('AU-CARD-05 the eyebrow is the layer and a group that adds something; the name, place, about and note follow [REQ-03]', () => {
    const m = buildCard({ ...base, card: card({ detail: { groupName: 'Cumbrian folds' } }) })
    expect(m.eyebrow).toEqual({ layerName: 'Sheepfolds', group: 'Cumbrian folds', text: t('card.eyebrow', { layer: 'Sheepfolds', group: 'Cumbrian folds' }), color: '#eb6834', icon: 'fold' })
    // The group is the artist's name here, so it adds nothing and the eyebrow is the layer alone (WEB-072).
    expect(buildCard({ ...base, card: card() }).eyebrow).toMatchObject({ group: null, text: 'Sheepfolds' })
    expect(m.name).toBe('Sheepfold at Rydal')
    expect(m.placeLine).toBe('Rydal, Cumbria')
    expect(m.about).toBe('A ring of stones.')
    expect(m.note).toBe('Check before you go.')
  })

  it('AU-CARD-06 photos show only when online; offline there is a placeholder and the credit still shows [REQ-03][REQ-13]', () => {
    const photos = [photo(1), photo(2, { page: 'https://commons.wikimedia.org/wiki/File:X.jpg', licence: 'CC0 1.0', artist: 'A. Person', src: 'https://upload.example/x.jpg' })]
    const on = buildCard({ ...base, card: card({ photos }) })
    expect(on.photos.map((p) => p.url)).toEqual(['https://example.test/p1.jpg', 'https://upload.example/x.jpg'])
    expect(on.photos[0]?.alt).toBe(t('card.photo_alt', { name: 'Sheepfold at Rydal', artist: 'Jane Doe' }))
    const off = buildCard({ ...base, online: false, card: card({ photos }) })
    expect(off.photos.map((p) => p.url)).toEqual([null, null])
    expect(off.photos[0]?.credit.text).toBe('Photo: Jane Doe, CC BY-SA 2.0, via Geograph')
    expect(off.photos[1]?.credit.text).toBe('Photo: A. Person, CC0 1.0, via Wikimedia Commons')
  })

  it('AU-CARD-07 the credit has the artist, the licence and the host as links in that order [REQ-13]', () => {
    const m = buildCard({ ...base, card: card({ photos: [photo(1)] }) })
    const parts = m.photos[0]!.credit.parts
    expect(parts.map((p) => p.text).join('')).toBe('Photo: Jane Doe, CC BY-SA 2.0, via Geograph')
    expect(parts.filter((p) => p.href).map((p) => [p.text, p.href])).toEqual([
      ['Jane Doe', 'https://www.geograph.org.uk/photo/1'],
      ['CC BY-SA 2.0', 'https://creativecommons.org/licenses/by-sa/2.0/'],
      ['Geograph', 'https://www.geograph.org.uk/photo/1'],
    ])
    const odd = buildCard({ ...base, card: card({ photos: [photo(1, { licence: 'All rights reserved' })] }) })
    expect(odd.photos[0]!.credit.parts.find((p) => p.text === 'All rights reserved')?.href).toBeNull()
  })

  it('AU-CARD-08 at most four photos are used, even if the store gave more [REQ-03]', () => {
    const m = buildCard({ ...base, card: card({ photos: [1, 2, 3, 4, 5, 6].map((n) => photo(n)) }) })
    expect(m.photos).toHaveLength(4)
  })

  it('AU-CARD-09 data line, more info link, hidden-by-filters line and visited state are carried [REQ-03][REQ-13]', () => {
    const m = buildCard({ ...base, card: card(), hiddenByFilters: true, visitedOn: '2026-11-02', wanted: true })
    expect(m.dataLine).toBe(t('card.data', { attribution: layer.attribution }))
    expect(m.hidden).toBe(true)
    expect(m.visited).toEqual({ on: '2026-11-02', text: t('card.visit.done', { date: '2 Nov 2026' }) })
    expect(m.wanted).toBe(true)
    const own = buildCard({ ...base, card: card({ detail: { url: 'https://example.test/more' } }) })
    expect(own.moreUrl).toBe('https://example.test/more')
    const none = buildCard({ ...base, layer: { ...layer, urlPrefixes: null }, card: card() })
    expect(none.moreUrl).toBeNull()
    // Edward, 28 December 2026: "More info links to same place as source, so no need for that"
    expect(m.moreUrl).toBeNull()
    const listed = (url: string) => buildCard({ ...base, card: card({ place: { id: 'nhle-1000001' }, detail: { src: null, wikidata: null, url } }) }).moreUrl
    expect(listed('https://historicengland.org.uk/listing/the-list/list-entry/1000001')).toBeNull()
    expect(listed('http://www.historicengland.org.uk/listing/the-list/list-entry/1000001/?section=official-list-entry')).toBeNull()
    expect(listed('https://en.wikipedia.org/wiki/Milestone')).toBe('https://en.wikipedia.org/wiki/Milestone')
    expect(none.dataLine).not.toBeNull()
    expect(buildCard({ ...base, layer: { ...layer, attribution: '' }, card: card() }).dataLine).toBeNull()
  })

  it('AU-CARD-10 a place with no detail row still gives a card with access, last seen, position and the source its id names [REQ-03]', () => {
    const c = card()
    const m = buildCard({ ...base, card: { ...c, detail: null as unknown as PlaceCard['detail'] } })
    // A compact layer drops `src` when the id carries it; the id "wd-q123" is a Wikidata record (D-DATA-02).
    expect(m.facts.map((f) => f.key)).toEqual(['access', 'seen', 'latlon', 'source'])
    expect(m.about).toBeNull()
    expect(m.placeLine).toBe('Rydal, Cumbria')
  })
})

describe('buildRemovedCard', () => {
  const SOCIETY_LAYER: CardLayer = {
    ...layer, key: 'milestones', name: 'Milestones and guide posts', kinds: null, urlPrefixes: { 'nhle-': 'https://historicengland.org.uk/listing/the-list/list-entry/' },
    attribution: 'Milestone data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised between 1 September 2024 and 17 November 2026). Contains Historic England data © Historic England.',
  }
  const stone = (id: string, url: string | null) =>
    card({ place: { id, name: 'Milestone, A56', kind: 'Milestone', seen: null }, detail: { groupName: null, artist: null, year: null, grid: null, src: null, wikidata: null, itemCount: null, url } })

  it('AU-CARD-13 a record of the Milestone Society has the Society\'s credit with its number and the revision date in place of the data line; the layer\'s other places keep the data line without the Society\'s sentence [REQ-13]', () => {
    const m = buildCard({ ...base, layer: SOCIETY_LAYER, card: stone('mss-zz_test01', 'https://www.geograph.org.uk/photo/1') })
    expect(m.society).toEqual({ record: 'ZZ_TEST01', revised: 'between 1 September 2024 and 17 November 2026' })
    expect(m.dataLine).toBeNull()
    expect(m.facts.map((f) => f.key)).toEqual(['access', 'latlon'])
    const other = buildCard({ ...base, layer: SOCIETY_LAYER, card: stone('nhle-1000001', null) })
    expect(other.society).toBeNull()
    expect(other.dataLine).toBe(t('card.data', { attribution: 'Contains Historic England data © Historic England.' }))
    expect(buildCard({ ...base, card: card() }).society).toBeNull()
  })

  it('AU-CARD-14 the button for more says "Photo on Geograph" when that is what opens, else "More info" [REQ-03]', () => {
    const label = (id: string, url: string | null) => buildCard({ ...base, layer: SOCIETY_LAYER, card: stone(id, url) }).moreLabel
    expect(label('mss-zz_test01', 'https://www.geograph.org.uk/photo/1')).toBe(t('card.more_geograph'))
    expect(label('nhle-1000001', null)).toBe(t('card.more'))
    expect(label('mss-zz_test01', 'https://www.geograph.org.uk/profile/1')).toBe(t('card.more'))
  })

  it('AU-CARD-12 a place that left the map gives a short card from its saved name and layer, with no facts, photos or link [REQ-09]', () => {
    const m = buildRemovedCard({
      snap: { placeId: 'old-1', name: 'Saved name', layer: 'sheepfolds' },
      layerName: 'Sheepfolds', layerColor: '#eb6834', layerIcon: 'fold', visitedOn: '2026-10-01', wanted: true,
    })
    expect(m).toMatchObject({ removed: true, name: 'Saved name', facts: [], photos: [], moreUrl: null, dataLine: null, wanted: true })
    expect(m.eyebrow.text).toBe('Sheepfolds')
    expect(m.visited?.text).toBe(t('card.visit.done', { date: '1 Oct 2026' }))
  })
})

describe('distanceChip', () => {
  const place = { lat5: 5445123, lon5: -299871 }

  it('AU-CARD-11 with a fix the chip says how far and which way, and what a reader hears; with none it is absent [REQ-06]', () => {
    expect(distanceChip(null, place, 'mi')).toBeNull()
    const chip = distanceChip({ lat: 54.45117, lon: -3.0 }, place, 'mi')!
    expect(chip.text).toMatch(/yd|mi/)
    expect(chip.direction).toBe('east')
    expect(chip.sr).toBe(t('card.distance_sr', { distance: chip.text, direction: chip.direction }))
    expect(chip.label).toBe(`${chip.text} ${chip.direction}`)
  })
})
