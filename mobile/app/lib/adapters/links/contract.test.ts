import { describe, expect, it } from 'vitest'
import { FakeLog } from '../log/fake'
import { createBrowserLinks } from './browser'
import { FakeLinks } from './fake'
import { createPhoneLinks } from './phone'
import { cleanName, geoDirectionsUrl, isOpenable, osmDirectionsUrl } from './urls'

describe('link rules', () => {
  it('AU-ADAPT-110 only https, mailto and geo links may be opened [REQ-03]', () => {
    expect(isOpenable('https://example.org/')).toBe(true)
    expect(isOpenable('mailto:a@example.org')).toBe(true)
    expect(isOpenable('geo:0,0?q=1,2(A)')).toBe(true)
    for (const bad of ['http://example.org/', 'javascript:alert(1)', 'intent://x#Intent;end', 'file:///etc/passwd', 'tel:123', 'https://a.test/\nx', '']) {
      expect(isOpenable(bad)).toBe(false)
    }
  })

  it('AU-ADAPT-111 the geo link strips brackets and control characters from the name and cuts it to 60 characters [REQ-03]', () => {
    expect(cleanName('Cerne (Giant)\n Abbas')).toBe('Cerne Giant Abbas')
    expect(cleanName('x'.repeat(100))).toHaveLength(60)
    expect(geoDirectionsUrl({ lat: 50.8139, lon: -2.4747, name: 'Cerne Abbas Giant' })).toBe('geo:0,0?q=50.8139,-2.4747(Cerne%20Abbas%20Giant)')
  })

  it('AU-ADAPT-112 the browser directions link is OpenStreetMap at zoom 17 [REQ-03]', () => {
    expect(osmDirectionsUrl({ lat: 50.8139, lon: -2.4747 })).toBe(
      'https://www.openstreetmap.org/?mlat=50.8139&mlon=-2.4747#map=17/50.8139/-2.4747',
    )
  })
})

describe('links adapters', () => {
  function win() {
    const calls: string[] = []
    const w = { open: (u: string, t?: string, f?: string) => void calls.push(`open ${u} ${t} ${f ?? ''}`.trim()), location: { href: '' } }
    return { w: w as unknown as Window, calls, loc: w.location }
  }

  it('AU-ADAPT-113 the phone assigns the location for geo and mailto and opens https in a new window [REQ-03]', async () => {
    const d = win()
    const links = createPhoneLinks(new FakeLog(), d.w)
    await links.directions({ lat: 1, lon: 2, name: 'Place' })
    expect(d.loc.href).toBe('geo:0,0?q=1,2(Place)')
    await links.openExternal('mailto:me@example.org')
    expect(d.loc.href).toBe('mailto:me@example.org')
    await links.openExternal('https://example.org/')
    expect(d.calls).toEqual(['open https://example.org/ _blank'])
  })

  it('AU-ADAPT-114 the browser opens in a new tab without an opener, and refused addresses are logged and not opened [REQ-03]', async () => {
    const d = win()
    const log = new FakeLog()
    const links = createBrowserLinks(log, d.w)
    await links.openExternal('https://example.org/')
    await links.openExternal('javascript:alert(1)')
    await links.directions({ lat: 1, lon: 2, name: 'P' })
    expect(d.calls).toEqual([
      'open https://example.org/ _blank noopener',
      'open https://www.openstreetmap.org/?mlat=1&mlon=2#map=17/1/2 _blank noopener',
    ])
    expect(log.entries()).toHaveLength(1)
    expect(log.entries()[0]?.level).toBe('warn')
  })

  it('AU-ADAPT-115 the fake records what is opened, refuses what the real ones refuse and can fail [REQ-03]', async () => {
    const f = new FakeLinks()
    await f.openExternal('https://a.test/')
    await f.openExternal('tel:1')
    expect(f.opened).toEqual(['https://a.test/'])
    expect(f.refused).toEqual(['tel:1'])
    f.setFailing(true)
    await expect(f.directions({ lat: 1, lon: 1, name: 'x' })).rejects.toThrow()
  })
})
