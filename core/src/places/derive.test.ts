import { describe, expect, it } from 'vitest'
import layersJson from '../../../data/layers.json'
import { directionsUri, kindOf, placeUrl, webDirectionsUrl } from './derive'

const LISTED = {
  kinds: { I: 'Listed building, Grade I', 'II*': 'Listed building, Grade II*' },
  urlPrefixes: {
    'nhle-': 'https://historicengland.org.uk/listing/the-list/list-entry/',
    'hes-lb': 'https://portal.historicenvironment.scot/designation/LB',
    'cadw-': 'https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=',
  },
}

describe('kindOf (WEB-005, D-DATA-02)', () => {
  it('CU-PLACE-10 the place\'s own kind wins [REQ-03]', () => {
    expect(kindOf({ kind: 'Church', grade: 'I' }, LISTED)).toBe('Church')
  })
  it('CU-PLACE-11 with no kind the layer\'s kind for the grade is used, as the website rebuilds it [REQ-03]', () => {
    expect(kindOf({ kind: null, grade: 'II*' }, LISTED)).toBe('Listed building, Grade II*')
    expect(kindOf({ kind: '', grade: 'I' }, LISTED)).toBe('Listed building, Grade I')
  })
  it('CU-PLACE-12 no kind and no layer kind for the grade gives null [REQ-03]', () => {
    expect(kindOf({ kind: null, grade: 'II' }, LISTED)).toBeNull()
    expect(kindOf({ kind: null, grade: null }, LISTED)).toBeNull()
    expect(kindOf({ kind: null, grade: 'I' }, { kinds: null, urlPrefixes: null })).toBeNull()
  })
})

describe('placeUrl (WEB-005, WEB-076)', () => {
  it('CU-PLACE-13 the record\'s own link wins [REQ-03]', () => {
    expect(placeUrl(LISTED, { id: 'nhle-1' }, { url: 'https://example.org/x' })).toBe('https://example.org/x')
  })
  it('CU-PLACE-14 otherwise the first layer prefix the id starts with gives the link (a compact record) [REQ-03]', () => {
    expect(placeUrl(LISTED, { id: 'nhle-1276026' }, null)).toBe('https://historicengland.org.uk/listing/the-list/list-entry/1276026')
    expect(placeUrl(LISTED, { id: 'hes-lb33168' }, { url: null })).toBe('https://portal.historicenvironment.scot/designation/LB33168')
    expect(placeUrl(LISTED, { id: 'cadw-300' }, { url: '' })).toBe('https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=300')
  })
  it('CU-PLACE-15 no link and no matching prefix gives null, so More info is hidden [REQ-03]', () => {
    expect(placeUrl(LISTED, { id: 'osm-n1' }, null)).toBeNull()
    expect(placeUrl({ kinds: null, urlPrefixes: null }, { id: 'nhle-1' })).toBeNull()
  })
  it('CU-PLACE-16 the first matching prefix in key order is used [REQ-03]', () => {
    const layer = { kinds: null, urlPrefixes: { 'a-': 'https://one/', 'a-b': 'https://two/' } }
    expect(placeUrl(layer, { id: 'a-b9' })).toBe('https://one/b9')
  })
  it('CU-PLACE-17 the prefixes the real manifest carries rebuild the website\'s links [REQ-03]', () => {
    const plaques = (layersJson as { key: string; urls?: Record<string, string> }[]).find((l) => l.key === 'plaques')!
    expect(placeUrl({ kinds: null, urlPrefixes: plaques.urls ?? null }, { id: 'op-76182' })).toBe('https://openplaques.org/plaques/76182')
  })
})

describe('directions', () => {
  it('CU-PLACE-18 a geo link carries the position and the name, encoded (WEB-076) [REQ-03]', () => {
    expect(directionsUri(5445123, -299871, 'Sheepfold at Rydal & "Co"')).toBe(
      'geo:54.45123,-2.99871?q=54.45123,-2.99871(Sheepfold%20at%20Rydal%20%26%20%22Co%22)',
    )
  })
  it('CU-PLACE-19 the web fallback is the website\'s own directions link (WEB-076) [REQ-03]', () => {
    expect(webDirectionsUrl(5445123, -299871)).toBe('https://www.google.com/maps/dir/?api=1&destination=54.45123,-2.99871')
  })
  it('CU-PLACE-20 parentheses in a name cannot break out of the label [REQ-03]', () => {
    expect(directionsUri(5400000, -300000, 'A (b)')).toBe('geo:54,-3?q=54,-3(A%20%28b%29)')
  })
})
