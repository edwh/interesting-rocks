import { describe, expect, it } from 'vitest'
import layersJson from '../../../data/layers.json'
import {
  MAP_ATTRIBUTION_HREF, MAP_ATTRIBUTION_TEXT, OVERVIEW_MAP_CREDIT, PHOTO_HOSTS, buildCredits, layerCreditsFor, type CreditsManifest,
} from './credits'

const DATA_LICENCES = [
  { name: 'Open Database Licence 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
  { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  { name: 'Open Government Licence v3.0', url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/' },
  { name: 'Public Domain Dedication and Licence 1.0', url: 'https://opendatacommons.org/licenses/pddl/1-0/' },
  { name: 'Photos: each under its own Creative Commons licence or public domain', url: '' },
]
const L = (key: string, over: Record<string, unknown> = {}) => ({
  idx: 0, key, name: key.toUpperCase(), family: 'art', attribution: `${key} attribution`, licence: 'CC0 and ODbL', source: 'src', fetched: '2026-11-30', ...over,
})
const manifest = (layers = [L('a'), L('b', { idx: 1 })], extra: Partial<CreditsManifest> = {}): CreditsManifest => ({ layers, dataLicences: DATA_LICENCES, licenceNotice: 'Notice.', ...extra })

describe('buildCredits (architecture.md 12)', () => {
  it('CU-CREDITS-01 there is one entry per layer in the manifest, in the manifest\'s order, with its words [REQ-13]', () => {
    const c = buildCredits(manifest([L('b', { idx: 1 }), L('a')]), [])
    expect(c.layers.map((l) => l.key)).toEqual(['b', 'a'])
    expect(c.layers[0]).toMatchObject({ key: 'b', name: 'B', attribution: 'b attribution', licence: 'CC0 and ODbL', source: 'src', fetched: '2026-11-30' })
    expect(c.problems).toEqual([])
  })
  it('CU-CREDITS-02 every layer of the real manifest is credited, with an attribution and a licence, and none is missing [REQ-13]', () => {
    const real = layersJson as unknown as CreditsManifest['layers']
    const c = buildCredits({ layers: real, dataLicences: DATA_LICENCES }, [])
    expect(c.layers).toHaveLength(25)
    expect(c.layers.map((l) => l.key)).toEqual(real.map((l) => l.key))
    for (const l of c.layers) {
      expect(l.attribution, l.key).not.toBe('')
      expect(l.licence, l.key).not.toBe('')
    }
    expect(c.problems).toEqual([])
  })
  it('CU-CREDITS-03 a layer with no attribution or no licence is reported, not silently shown bare [REQ-13]', () => {
    const c = buildCredits(manifest([L('a', { attribution: '' }), L('b', { licence: ' ', idx: 1 })]), [])
    expect(c.problems).toEqual(['layer a has no attribution', 'layer b has no licence'])
    expect(c.layers).toHaveLength(2)
  })
  it('CU-CREDITS-04 two layers with one key are reported [REQ-13]', () => {
    expect(buildCredits(manifest([L('a'), L('a', { idx: 1 })]), []).problems).toContain('layer a is listed twice')
  })
  it('CU-CREDITS-05 licence words link to the manifest\'s licence list: ODbL, CC0, Open Government Licence and public domain [REQ-13]', () => {
    const c = buildCredits(
      manifest([
        L('x', { licence: 'CC0 and ODbL' }),
        L('y', { idx: 1, licence: 'Open Government Licence v3.0' }),
        L('z', { idx: 2, licence: 'Public domain (Open Plaques, PDDL 1.0); CC0' }),
        L('w', { idx: 3, licence: 'MIT (this project)' }),
      ]),
      [],
    )
    expect(c.layers.map((l) => l.licenceLinks.map((k) => k.name))).toEqual([
      ['Open Database Licence 1.0', 'CC0 1.0'],
      ['Open Government Licence v3.0'],
      ['CC0 1.0', 'Public Domain Dedication and Licence 1.0'],
      [],
    ])
    expect(c.layers[0]?.licenceLinks[0]?.url).toBe('https://opendatacommons.org/licenses/odbl/1-0/')
  })
  it('CU-CREDITS-06 a licence the manifest does not list gets no link rather than a guessed one [REQ-13]', () => {
    const c = buildCredits(manifest([L('x', { licence: 'ODbL' })], { dataLicences: [] }), [])
    expect(c.layers[0]?.licenceLinks).toEqual([])
  })
  it('CU-CREDITS-07 the data licences and the notice come from the manifest, and a licence with no link is kept without one [REQ-13]', () => {
    const c = buildCredits(manifest(), [])
    expect(c.dataLicences).toHaveLength(5)
    expect(c.dataLicences[4]?.url).toBeNull()
    expect(c.licenceNotice).toBe('Notice.')
    expect(buildCredits({ layers: [L('a')] }, []).dataLicences).toEqual([])
  })
  it('CU-CREDITS-08 the map credit is OpenStreetMap contributors and links to its copyright page, always [REQ-13]', () => {
    const c = buildCredits(manifest(), [])
    expect(c.map.onMap).toEqual({ text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' })
    expect(MAP_ATTRIBUTION_TEXT).toBe('© OpenStreetMap contributors')
    expect(MAP_ATTRIBUTION_HREF).toBe('https://www.openstreetmap.org/copyright')
    expect(c.map.overview).toBe(OVERVIEW_MAP_CREDIT)
    expect(OVERVIEW_MAP_CREDIT).toContain('Open Database Licence 1.0')
  })
  it('CU-CREDITS-09 the photo hosts are Wikimedia Commons and Geograph, with their sites [REQ-13]', () => {
    expect(buildCredits(manifest(), []).photoHosts).toEqual(PHOTO_HOSTS)
    expect(PHOTO_HOSTS.map((h) => h.key)).toEqual(['commons', 'geograph'])
    expect(PHOTO_HOSTS.map((h) => h.href)).toEqual(['https://commons.wikimedia.org/', 'https://www.geograph.org.uk/'])
  })
  it('CU-CREDITS-10 third-party parts are listed by name, ignoring case, with their licence text id; one with no licence is reported [REQ-13]', () => {
    const c = buildCredits(manifest(), [
      { name: 'vue', version: '3.5.0', licence: 'MIT', homepage: 'https://vuejs.org', textId: 'a1' },
      { name: 'Capacitor', version: '8.0.0', licence: 'MIT', homepage: '', textId: 'a1' },
      { name: 'leaflet', version: '1.9.4', licence: '', homepage: '', textId: 'b2' },
    ])
    expect(c.thirdParty.map((p) => p.name)).toEqual(['Capacitor', 'leaflet', 'vue'])
    expect(c.problems).toEqual(['package leaflet has no licence'])
  })
})

describe('the Milestone Society\'s part of the credits', () => {
  it('CU-CREDITS-13 it is there when a layer names the Society\'s copyright, with the dates of the milestones layer before any other\'s [REQ-13]', () => {
    const own = L('boundarystones', { attribution: 'Data © The Milestone Society, used with permission (spreadsheets revised 22 September 2026).' })
    const all = L('milestones', { idx: 1, attribution: 'Milestone data © The Milestone Society, used with permission (spreadsheets revised between 1 September 2024 and 17 November 2026).' })
    expect(buildCredits(manifest(), []).society).toBeNull()
    expect(buildCredits(manifest([own]), []).society).toEqual({ revised: '22 September 2026' })
    expect(buildCredits(manifest([own, all]), []).society).toEqual({ revised: 'between 1 September 2024 and 17 November 2026' })
  })
})

describe('layerCreditsFor (WEB-017)', () => {
  const layers = [L('a'), L('b', { idx: 1 }), L('c', { idx: 2, attribution: '' })]
  it('CU-CREDITS-11 each layer that is on credits its data, in manifest order, and a layer that is off does not [REQ-13]', () => {
    expect(layerCreditsFor(layers, (l) => l.key !== 'a')).toEqual([{ key: 'b', name: 'B', attribution: 'b attribution' }])
    expect(layerCreditsFor(layers, () => true).map((c) => c.key)).toEqual(['a', 'b'])
  })
  it('CU-CREDITS-12 a layer with no attribution is left out of the line [REQ-13]', () => {
    expect(layerCreditsFor(layers, (l) => l.key === 'c')).toEqual([])
  })
})
