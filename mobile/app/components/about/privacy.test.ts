import { describe, expect, it } from 'vitest'
import { DEFAULT_TILE_URL, DEFAULT_WEBSITE_URL, hostOf } from '@rocks/core/config'
import { POSTCODES_BASE } from '~/lib/adapters/geocoder/postcodes'
import { OSM_FOLLOW_MAX_ZOOM } from '~/lib/map/baseLayers/OsmLayer'
import { PRIVACY_VALUES, fillPrivacy, parsePrivacy } from './privacy'

// The shipped notice, read from disk (the app gets it from the build; see mobile/modules/privacy.ts). Node's types are
// not part of the app's type check, so fs is typed here by hand.
async function shippedNotice(): Promise<string> {
  // Vitest runs in mobile/.
  const fs = (await import('node:fs')) as unknown as { readFileSync(p: string, enc: 'utf8'): string }
  return fs.readFileSync('../core/text/privacy.en-GB.md', 'utf8')
}

describe('parsePrivacy', () => {
  it('AU-PRIV-01 headings, paragraphs and lists are read, wrapped lines joined [REQ-14]', () => {
    const md = '# Title\n\n## First\n\nOne line\nwraps here.\n\n- item one\n  continues\n- item two\n\nAfter.\n'
    expect(parsePrivacy(md)).toEqual([
      { kind: 'title', text: 'Title' },
      { kind: 'heading', text: 'First' },
      { kind: 'para', text: 'One line wraps here.' },
      { kind: 'list', items: ['item one continues', 'item two'] },
      { kind: 'para', text: 'After.' },
    ])
  })

  it('AU-PRIV-02 the owner values are filled; one not set stays visible as its placeholder [REQ-14][REQ-17]', () => {
    const filled = fillPrivacy('Run by {owner}. Write to {contact}. Kept {log_days} days.', {
      owner: 'A Person',
      contact: 'a@example.org',
      mailer: '',
      delete_url: '',
      log_days: '14',
    })
    expect(filled).toBe('Run by A Person. Write to a@example.org. Kept 14 days.')
    expect(fillPrivacy('Mail by {mailer}.', { owner: '', contact: '', mailer: '', delete_url: '', log_days: '' })).toBe(
      'Mail by {mailer}.',
    )
    expect(PRIVACY_VALUES).toEqual(['owner', 'contact', 'mailer', 'delete_url', 'log_days'])
  })

  it('AU-PRIV-03 the shipped notice parses into its sections and names postcodes.io, OpenStreetMap and Wikimedia Commons [REQ-14]', async () => {
    const blocks = parsePrivacy(await shippedNotice())
    expect(blocks[0]).toEqual({ kind: 'title', text: 'Privacy notice' })
    const headings = blocks.filter((b) => b.kind === 'heading').map((b) => (b.kind === 'heading' ? b.text : ''))
    expect(headings.length).toBeGreaterThanOrEqual(8)
    const all = JSON.stringify(blocks)
    for (const name of ['postcodes.io', 'OpenStreetMap', 'Wikimedia Commons']) expect(all).toContain(name)
  })
})

describe('the shipped notice says what the app does (REQ-14)', () => {
  // Every outside host the app's code can reach, with the name the notice must give it. A host added to the code
  // without a row here fails the first test; a row whose name the notice lacks fails the second.
  const KNOWN_HOSTS: Record<string, string> = {
    'tile.openstreetmap.org': 'OpenStreetMap',
    'api.postcodes.io': 'postcodes.io',
    // the website (About, the source link, shared links), opened in the phone's browser, and the copies of a few
    // photos (the data's photo base); the server is on the same host
    'interesting-rocks.org': 'our website',
    'commons.wikimedia.org': 'Wikimedia Commons',
    'www.geograph.org.uk': 'Geograph',
  }
  // The hosts the code names itself (the photo hosts come from the data, and are in the table by hand).
  const FROM_CODE = [POSTCODES_BASE, DEFAULT_WEBSITE_URL]

  it('AU-PRIV-04 every host the code can reach has a name, and the notice names each one [REQ-14]', async () => {
    const notice = await shippedNotice()
    // The map is in the app (decision I-99): no tile server is asked unless a build is given one.
    expect(DEFAULT_TILE_URL).toBe('')
    for (const url of FROM_CODE) {
      const host = hostOf(url.replace('{z}/{x}/{y}.png', 'x'))
      expect(host && KNOWN_HOSTS[host], `no name for ${url}`).toBeTruthy()
    }
    for (const name of Object.values(KNOWN_HOSTS)) expect(notice, name).toContain(name)
    expect(notice).toContain('our server')
  })

  it('AU-PRIV-05 the notice never claims the position is sent nowhere, and states what the versions with an online map sent while following, from the zoom they used [REQ-14]', async () => {
    const notice = (await shippedNotice()).replace(/\s+/g, ' ')
    expect(notice).not.toMatch(/position is never sent/i)
    expect(notice).toContain('When a place card opens')
    expect(notice).toContain('following you')
    // a tile of the cap zoom at the equator, in km, is what the notice says
    const km = (40075.016 / 2 ** OSM_FOLLOW_MAX_ZOOM).toFixed(1)
    expect(Number(km)).toBeCloseTo(2.4, 0)
    expect(notice).toContain('about 2.5 kilometres across')
    expect(Math.abs(Number(km) - 2.5)).toBeLessThan(0.2)
  })

  it('AU-PRIV-07 no word the app shows claims the position never leaves the phone, and the setting of a build with an online map says what that map sees (I-18), while the welcome and the location explainer name no map server (I-99) [REQ-14]', async () => {
    const fs = (await import('node:fs')) as unknown as { readFileSync(p: string, enc: 'utf8'): string }
    const catalogue = JSON.parse(fs.readFileSync('../core/text/en-GB.json', 'utf8')) as Record<string, string>
    const CLAIM = /position (stays on (this|your) phone|is never sent|is not sent anywhere|never leaves)|nothing about (your )?position/i
    for (const [key, text] of Object.entries(catalogue)) expect(text, key).not.toMatch(CLAIM)
    expect(catalogue['settings.online_hint']).toContain('OpenStreetMap')
    expect(catalogue['settings.online_hint']).toMatch(/area/)
    for (const key of ['welcome.position', 'loc.explain_body']) expect(catalogue[key], key).not.toContain('OpenStreetMap')
    expect(catalogue['settings.online_hint']).toMatch(/follows you/)
    // The notice as the design shows it (ux.md S-21) is the shipped notice's text, not an older one.
    const ux = fs.readFileSync('../docs/app/design/ux.md', 'utf8').replace(/\s+/g, ' ')
    expect(ux).not.toMatch(/position is never sent/i)
    const notice = (await shippedNotice()).replace(/^#+ /gm, '').replace(/\s+/g, ' ')
    const firstPara = /What stays on your phone (.*?) What leaves your phone/.exec(notice)?.[1]
    expect(firstPara).toBeTruthy()
    expect(ux).toContain(firstPara as string)
  })

  it('AU-PRIV-06 the notice gives the report distance band the reports really send [REQ-14]', async () => {
    const notice = (await shippedNotice()).replace(/\s+/g, ' ')
    expect(notice).toContain('25 metres')
    expect(notice).toContain('500 metres')
  })
})
