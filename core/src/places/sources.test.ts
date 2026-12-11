import { describe, expect, it } from 'vitest'
import { sourceRefs } from './sources'

const refs = (id: string, src: string | null = null, wikidata: string | null = null) => sourceRefs({ id }, { src, wikidata })

describe('sourceRefs (WEB-077, D-DATA-02)', () => {
  it('CU-SRC-01 the nine recognised sources become a catalogue key, an id where the words take one, and a link [REQ-13]', () => {
    const src = [
      'wikidata Q125020009', 'osm way 555', 'commons File:Angel of the North.jpg', 'geograph 12345', 'openplaques 76182',
      'nhle 1276026', 'hes LB33168', 'cadw 300', 'gcr 12/3', 'lpo Ingleborough',
    ].join('; ')
    const r = refs('x', src)
    expect(r.map((x) => [x.key, x.id ?? null, x.href])).toEqual([
      ['src.wikidata', 'Q125020009', 'https://www.wikidata.org/wiki/Q125020009'],
      ['src.osm', null, 'https://www.openstreetmap.org/way/555'],
      ['src.commons', null, 'https://commons.wikimedia.org/wiki/File%3AAngel_of_the_North.jpg'],
      ['src.geograph', null, 'https://www.geograph.org.uk/photo/12345'],
      ['src.openplaques', null, 'https://openplaques.org/plaques/76182'],
      ['src.nhle', '1276026', 'https://historicengland.org.uk/listing/the-list/list-entry/1276026'],
      ['src.hes', 'LB33168', 'https://portal.historicenvironment.scot/designation/LB33168'],
      ['src.cadw', '300', 'https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=300'],
      ['src.gcr', '12, 3', null],
      ['src.lpo', 'Ingleborough', null],
    ])
    expect(r.every((x) => x.n === 1)).toBe(true)
  })
  it('CU-SRC-02 repeats collapse to one with a count, "OpenStreetMap (2)" (WEB-077) [REQ-13]', () => {
    const r = refs('x', 'osm node 1; osm way 2; wikidata Q5')
    expect(r.map((x) => [x.key, x.n])).toEqual([['src.wikidata', 1], ['src.osm', 2]])
    expect(r[1]?.href).toBe('https://www.openstreetmap.org/node/1') // the first one's link
  })
  it('CU-SRC-03 the wikidata field is added when src does not already have it [REQ-13]', () => {
    expect(refs('x', 'osm node 1', 'Q42').map((x) => x.key)).toEqual(['src.wikidata', 'src.osm'])
    expect(refs('x', 'wikidata Q42', 'Q42')).toHaveLength(1)
    expect(refs('x', null, 'Q42')).toMatchObject([{ key: 'src.wikidata', id: 'Q42' }])
  })
  it('CU-SRC-04 a compact record has no src, so the source is read from its id (WEB-005) [REQ-13]', () => {
    expect(refs('nhle-1276026')).toMatchObject([{ key: 'src.nhle', id: '1276026' }])
    expect(refs('hes-lb33168')).toMatchObject([{ key: 'src.hes', id: 'LB33168' }])
    expect(refs('cadw-300')).toMatchObject([{ key: 'src.cadw', id: '300' }])
    expect(refs('op-76182')).toMatchObject([{ key: 'src.openplaques', href: 'https://openplaques.org/plaques/76182' }])
    expect(refs('osm-n12')).toMatchObject([{ key: 'src.osm', href: 'https://www.openstreetmap.org/node/12' }])
    expect(refs('osm-w12')[0]?.href).toBe('https://www.openstreetmap.org/way/12')
    expect(refs('osm-r12')[0]?.href).toBe('https://www.openstreetmap.org/relation/12')
    expect(refs('wd-q125020009')).toMatchObject([{ key: 'src.wikidata', id: 'Q125020009' }])
  })
  it('CU-SRC-05 an id that follows no pattern gives no source [REQ-13]', () => {
    expect(refs('arch-at-goodwood')).toEqual([])
    expect(refs('nhle-abc')).toEqual([])
  })
  it('CU-SRC-06 "hand" reads Added by the makers of this map and a bare site name is shown as text, minus "(official list)" [REQ-13]', () => {
    expect(refs('x', 'hand')).toEqual([{ key: 'src.hand', href: null, n: 1 }])
    expect(refs('x', 'sheepfoldscumbria.co.uk (official list)')).toEqual([{ key: null, text: 'sheepfoldscumbria.co.uk', href: null, n: 1 }])
  })
  it('CU-SRC-07 internal strings no longer leak into the card (BUG-020) [REQ-13]', () => {
    for (const leak of ['london-ghostsigns faded-ghostsign', 'london-ghostsigns hovis ', '+', '+  +', 'P625 author Q692', 'author Q5686', ' ']) {
      expect(refs('x', leak), leak).toEqual([])
    }
  })
  it('CU-SRC-08 the one real record whose src has a trailing space is tidy (BUG-020) [REQ-13]', () => {
    expect(refs('h-ghostsigns-343b65a4', 'london-ghostsigns faded-ghostsign ')).toEqual([])
  })
  it('CU-SRC-09 a geological site that names a country is not made to look like a numbered site [REQ-13]', () => {
    expect(refs('x', 'gcr scotland')).toMatchObject([{ key: 'src.gcr', id: 'Scotland', href: null }])
    expect(refs('x', 'gcr 77')).toMatchObject([{ key: 'src.gcr', id: '77' }])
  })
  it('CU-SRC-10 a Commons file name with spaces is encoded the way the website does [REQ-13]', () => {
    expect(refs('x', 'commons File:A b.JPG')[0]?.href).toBe('https://commons.wikimedia.org/wiki/File%3AA_b.JPG')
  })
})
