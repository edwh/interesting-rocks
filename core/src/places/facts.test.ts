import { describe, expect, it } from 'vitest'
import { eyebrow, factRows, formatLatLon, type FactsInput } from './facts'

const layer = { name: 'Andy Goldsworthy', kinds: null, urlPrefixes: null }
const place = { id: 'p', kind: 'Sheepfold', grade: null, access: 0 as const, approx: null, lat5: 5445123, lon5: -299871, seen: null }
const detail = { artist: 'Andy Goldsworthy', author: null, year: '1996', grid: 'NY 36556 06226', src: 'wikidata Q1; osm node 2', wikidata: null, seenBy: null, itemCount: 3, groupName: null }
const input = (over: Partial<FactsInput> = {}): FactsInput => ({ place, detail, photos: [], layer, visitedOn: null, currentYear: 2026, ...over })
const keys = (i: FactsInput) => factRows(i).map((r) => r.key)

describe('factRows (WEB-074)', () => {
  it('CU-FACT-01 the rows come in the website\'s order: Artist, Writer, Type, Date, Access, Last seen, Grid ref, Lat long, Source [REQ-03]', () => {
    const all = input({ detail: { ...detail, author: 'A Writer' } })
    expect(keys(all)).toEqual(['artist', 'author', 'type', 'date', 'access', 'seen', 'grid', 'latlon', 'source'])
  })
  it('CU-FACT-02 a row with no value is left out, but Access, Last seen and Lat long always show [REQ-03]', () => {
    const bare = input({ detail: null, place: { ...place, kind: null } })
    expect(keys(bare)).toEqual(['access', 'seen', 'latlon'])
  })
  it('CU-FACT-03 empty strings count as no value [REQ-03]', () => {
    expect(keys(input({ detail: { ...detail, artist: '', year: '', grid: '', src: null } }))).toEqual(['type', 'access', 'seen', 'latlon'])
  })
  it('CU-FACT-04 Type is the kind with the number of parts when there are several (WEB-074) [REQ-03]', () => {
    expect(factRows(input()).find((r) => r.key === 'type')).toEqual({ key: 'type', value: 'Sheepfold', count: 3 })
    expect(factRows(input({ detail: { ...detail, itemCount: 1 } })).find((r) => r.key === 'type')).toEqual({ key: 'type', value: 'Sheepfold', count: null })
    expect(factRows(input({ detail: { ...detail, itemCount: null } })).find((r) => r.key === 'type')).toEqual({ key: 'type', value: 'Sheepfold', count: null })
  })
  it('CU-FACT-05 Type falls back to the layer\'s kind for the grade, as a compact layer needs [REQ-03]', () => {
    const listed = { name: 'Listed buildings', kinds: { 'II*': 'Listed building, Grade II*' }, urlPrefixes: null }
    const r = factRows(input({ layer: listed, place: { ...place, kind: null, grade: 'II*' }, detail: null }))
    expect(r.find((x) => x.key === 'type')).toEqual({ key: 'type', value: 'Listed building, Grade II*', count: null })
  })
  it('CU-FACT-06 the date is the record\'s year as it stands, which already reads "Listed 1990" for a listed building [REQ-03]', () => {
    expect(factRows(input({ detail: { ...detail, year: 'Listed 1990' } })).find((r) => r.key === 'date')).toEqual({ key: 'date', value: 'Listed 1990' })
  })
  it('CU-FACT-07 Access shows for all four values, "Access not recorded" included (BUG-001) [REQ-03][REQ-04]', () => {
    for (const [code, key] of [[0, 'open'], [1, 'limited'], [2, 'unknown'], [3, 'gone']] as const) {
      expect(factRows(input({ place: { ...place, access: code } })).find((r) => r.key === 'access')).toEqual({ key: 'access', value: key })
    }
  })
  it('CU-FACT-08 Last seen carries the evidence (WEB-075) [REQ-03]', () => {
    const r = factRows(input({ place: { ...place, seen: '2019-05-04' }, detail: { ...detail, seenBy: 'photo' }, photos: [{ date: '2019-05-04', artist: 'A', page: 'p' }] }))
    expect(r.find((x) => x.key === 'seen')).toEqual({ key: 'seen', value: { kind: 'photo', date: '2019-05-04', who: 'A', photoPage: 'p', stale: false } })
    const mine = factRows(input({ visitedOn: '2026-12-05' }))
    expect(mine.find((x) => x.key === 'seen')).toMatchObject({ value: { kind: 'you', date: '2026-12-05' } })
  })
  it('CU-FACT-09 the position is up to five decimals and "approx" is set only when the pin is an estimate [REQ-03]', () => {
    expect(factRows(input()).find((r) => r.key === 'latlon')).toEqual({ key: 'latlon', lat: '54.45123', lon: '-2.99871', approx: false })
    expect(factRows(input({ place: { ...place, approx: 1 } })).find((r) => r.key === 'latlon')).toMatchObject({ approx: true })
    expect(factRows(input({ place: { ...place, approx: 0 } })).find((r) => r.key === 'latlon')).toMatchObject({ approx: false })
  })
  it('CU-FACT-15 a type the name begins with is not said again, unless it counts the parts (as on the website) [REQ-03]', () => {
    const named = (name: string, over: Partial<FactsInput> = {}) => keys(input({ place: { ...place, name, kind: 'Milestone' }, detail: null, ...over }))
    expect(named('Milestone, A56')).not.toContain('type')
    expect(named('milestone')).not.toContain('type')
    expect(named('Old stone, A56')).toContain('type')
    expect(named('Milestone, A56', { detail: { ...detail, itemCount: 3 } })).toContain('type')
  })
  it('CU-FACT-16 a Milestone Society record has no Last seen of nothing, for its note says when it was last recorded; a visit still shows [REQ-03][REQ-13]', () => {
    const stone = { ...place, id: 'mss-ch_chwa03' }
    expect(keys(input({ place: stone }))).not.toContain('seen')
    expect(keys(input({ place: stone, visitedOn: '2026-12-05' }))).toContain('seen')
    expect(keys(input({ place: { ...stone, id: 'nhle-1' } }))).toContain('seen')
  })
  it('CU-FACT-10 Source holds the refs, and no row when there are none [REQ-03][REQ-13]', () => {
    const r = factRows(input()).find((x) => x.key === 'source')
    expect(r?.key === 'source' && r.value.map((s) => s.key)).toEqual(['src.wikidata', 'src.osm'])
    expect(keys(input({ detail: { ...detail, src: null } }))).not.toContain('source')
  })
})

describe('formatLatLon', () => {
  it('CU-FACT-11 whole numbers of 1e-5 degree print without trailing zeros, as the website\'s join does [REQ-03]', () => {
    expect(formatLatLon(5150740, -12780)).toEqual({ lat: '51.5074', lon: '-0.1278' })
    expect(formatLatLon(5400000, -300000)).toEqual({ lat: '54', lon: '-3' })
    expect(formatLatLon(4980001, 1)).toEqual({ lat: '49.80001', lon: '0.00001' })
    expect(formatLatLon(5000000, -5)).toEqual({ lat: '50', lon: '-0.00005' })
  })
})

describe('eyebrow (WEB-072)', () => {
  const name = 'Andy Goldsworthy'
  it('CU-FACT-12 it is the layer name, plus the group when the group adds something [REQ-03]', () => {
    expect(eyebrow({ name: 'Plaques' }, { groupName: 'Blue plaque', artist: null })).toEqual({ layerName: 'Plaques', group: 'Blue plaque' })
  })
  it('CU-FACT-13 the group is left out when it is the layer\'s own name, singular or plural, or the artist [REQ-03]', () => {
    expect(eyebrow({ name: 'Plaques' }, { groupName: 'plaques', artist: null }).group).toBeNull()
    expect(eyebrow({ name: 'Plaques' }, { groupName: 'Plaque', artist: null }).group).toBeNull()
    expect(eyebrow({ name }, { groupName: 'Andy Goldsworthy', artist: null }).group).toBeNull()
    expect(eyebrow({ name: 'Sculpture' }, { groupName: 'Antony Gormley', artist: 'Antony Gormley' }).group).toBeNull()
  })
  it('CU-FACT-14 no group, or no detail, gives the layer alone [REQ-03]', () => {
    expect(eyebrow({ name: 'X' }, null)).toEqual({ layerName: 'X', group: null })
    expect(eyebrow({ name: 'X' }, { groupName: '', artist: null }).group).toBeNull()
  })
})
