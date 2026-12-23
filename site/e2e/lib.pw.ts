import { expect, test } from '@playwright/test'

// The small helpers the pages use, checked on their own: the Milestone Society's record numbers and credit
// (app/lib/society.ts), and a place's source links and a photo's licence link (app/lib/map/sources.ts).

test.describe('the Milestone Society\'s records', () => {
  test('a record\'s number is written as the Society writes it, fractions included', async () => {
    const { fromSociety, societyId } = await import('../app/lib/society')
    expect(societyId('mss-ch_chwa03')).toBe('CH_CHWA03')
    expect(societyId('mss-fp-ag_nn0521v')).toBe('AG_NN0521V')
    expect(societyId('mss-cn-bol-08q')).toBe('BOL-08¼')
    expect(societyId('mss-cn-bol-08h')).toBe('BOL-08½')
    expect(societyId('mss-cn-bol-08t')).toBe('BOL-08¾')
    // only a canal milepost's id spells a fraction
    expect(societyId('mss-ch_abc08q')).toBe('CH_ABC08Q')
    expect(societyId('nhle-1132462')).toBe('')
    expect(fromSociety('mss-ch_chwa03')).toBe(true)
    expect(fromSociety('nhle-1132462')).toBe(false)
  })

  test('the layer\'s credit loses the Society\'s sentence, and nothing else, for places that are not the Society\'s', async () => {
    const { withoutSociety } = await import('../app/lib/society')
    const rest = 'Contains Historic England data © Historic England. © OpenStreetMap contributors (ODbL). Photos credited individually.'
    const credit = `Milestone data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised between 1 September 2024 and 17 November 2026). ${rest}`
    expect(withoutSociety(credit)).toBe(rest)
    expect(withoutSociety(rest)).toBe(rest)
  })
})

test.describe('a place\'s sources', () => {
  test('are links to the source records, read from the id when the data leaves out its source', async () => {
    const { sourceLinks } = await import('../app/lib/map/sources')
    expect(sourceLinks({ id: 'nhle-1132462' })).toEqual([{ label: 'Historic England list entry 1132462', href: 'https://historicengland.org.uk/listing/the-list/list-entry/1132462', n: 1 }])
    expect(sourceLinks({ id: 'osm-w123' })).toEqual([{ label: 'OpenStreetMap', href: 'https://www.openstreetmap.org/way/123', n: 1 }])
    expect(sourceLinks({ id: 'wd-q2293146' })[0]?.href).toBe('https://www.wikidata.org/wiki/Q2293146')
    expect(sourceLinks({ id: 'mss-ch_chwa03' })[0]?.label).toBe('Milestone Society record CH_CHWA03')
    // several of one kind are counted, and a Wikidata id beside the source is added once
    const many = sourceLinks({ id: 'x', src: 'osm node 1; osm way 2; wikidata Q5', wikidata: 'Q5' })
    expect(many).toEqual([{ label: 'Wikidata Q5', href: 'https://www.wikidata.org/wiki/Q5', n: 1 }, { label: 'OpenStreetMap', href: 'https://www.openstreetmap.org/node/1', n: 2 }])
    // a source no rule knows is shown as written, without a link
    expect(sourceLinks({ id: 'x', src: 'hand' })).toEqual([{ label: 'Added by the makers of this map', href: '', n: 1 }])
    expect(sourceLinks({ id: 'x' })).toEqual([])
  })

  test('only https addresses become links, and each Creative Commons licence links to its own page', async () => {
    const { httpsOnly, licenceUrl } = await import('../app/lib/map/sources')
    expect(httpsOnly('https://commons.wikimedia.org/wiki/File:A.jpg')).toBe(true)
    for (const bad of ['http://example.com', 'javascript:alert(1)', ' https://x', '', undefined]) expect(httpsOnly(bad), String(bad)).toBe(false)
    expect(licenceUrl('CC BY-SA 2.0')).toBe('https://creativecommons.org/licenses/by-sa/2.0/')
    expect(licenceUrl('CC BY 2.5')).toBe('https://creativecommons.org/licenses/by/2.5/')
    expect(licenceUrl('CC BY-SA 3.0 de')).toBe('https://creativecommons.org/licenses/by-sa/3.0/de/')
    expect(licenceUrl('CC0')).toBe('https://creativecommons.org/publicdomain/zero/1.0/')
    expect(licenceUrl('Public domain')).toBe('https://creativecommons.org/publicdomain/mark/1.0/')
    expect(licenceUrl('All rights reserved')).toBe('')
  })
})
