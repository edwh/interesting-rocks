import { describe, expect, it } from 'vitest'
import { creditsSociety, fromSociety, societyId, societyRevised, withoutSociety } from './society'

const LAYER =
  'Milestone data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised between 1 September 2024 and 17 November 2026). Contains Historic England data © Historic England. Photos credited individually.'
const OWN = 'Data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised 22 September 2026).'

describe('the Milestone Society credit', () => {
  it('CU-SOC-01 a record of the Society is known by its id, and gives the Society\'s own number back [REQ-13]', () => {
    expect([fromSociety('mss-ch_chwa03'), fromSociety('nhle-1000001'), fromSociety('osm-n101')]).toEqual([true, false, false])
    const numbers = { 'mss-ch_chwa03': 'CH_CHWA03', 'mss-fp-ag_nn0521v': 'AG_NN0521V', 'mss-cn-bol-08q': 'BOL-08¼', 'mss-cn-bol-08h': 'BOL-08½', 'mss-cn-llc-0635e': 'LLC-063⅝', 'mss-cn-mac-01': 'MAC-01', 'mss-bm-gl_dfcinlit210em': 'GL_DFCINLIT210EM', 'nhle-1000001': '' }
    for (const [id, number] of Object.entries(numbers)) expect(societyId(id), id).toBe(number)
  })

  it('CU-SOC-02 the revision date of the data comes from the layer\'s credit, as one day or a range [REQ-13]', () => {
    expect(societyRevised(LAYER)).toBe('between 1 September 2024 and 17 November 2026')
    expect(societyRevised(OWN)).toBe('22 September 2026')
    expect(societyRevised('© OpenStreetMap contributors (ODbL).')).toBe('')
    expect([creditsSociety(LAYER), creditsSociety(OWN), creditsSociety('© OpenStreetMap contributors (ODbL).')]).toEqual([true, true, false])
  })

  it('CU-SOC-03 a place of the layer that is not the Society\'s is credited without it [REQ-13]', () => {
    expect(withoutSociety(LAYER)).toBe('Contains Historic England data © Historic England. Photos credited individually.')
    expect(withoutSociety('© OpenStreetMap contributors (ODbL).')).toBe('© OpenStreetMap contributors (ODbL).')
  })
})
