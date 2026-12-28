import { describe, expect, it } from 'vitest'
import { DEFAULT_WEBSITE_URL } from '../config'
import { parseLink, placePageUrl, placeShareUrl, siteMapUrl } from './index'
import type { LinkContext } from './index'

const ctx: LinkContext = { serverUrl: 'https://rocks.example.org/', build: 'release' }
const TOKEN = 'abcdefghijklmnop_-ABCDEFGHIJ0123456789'

describe('parseLink place links', () => {
  it('CU-LINK-01 the app scheme place link gives the id [REQ-03]', () => {
    expect(parseLink('interestingrocks://place/angel-of-the-north', ctx)).toEqual({
      kind: 'place',
      id: 'angel-of-the-north',
    })
  })

  it('CU-LINK-02 the scheme is matched without regard to case and a trailing slash is allowed [REQ-03]', () => {
    expect(parseLink('InterestingRocks://place/abc-1/', ctx)).toEqual({ kind: 'place', id: 'abc-1' })
  })

  it('CU-LINK-03 the website\'s map with a fragment gives the id, with or without slash or index.html [REQ-03]', () => {
    for (const u of [
      'https://interesting-rocks.org/map/#abc-1',
      'https://interesting-rocks.org/map#abc-1',
      'https://interesting-rocks.org/map/index.html#abc-1',
    ]) {
      expect(parseLink(u, ctx), u).toEqual({ kind: 'place', id: 'abc-1' })
    }
  })

  it('CU-LINK-04 an id must be 1 to 80 characters of a-z, 0-9, hyphen and underscore [REQ-03]', () => {
    expect(parseLink(`interestingrocks://place/${'a'.repeat(80)}`, ctx).kind).toBe('place')
    expect(parseLink('https://interesting-rocks.org/map/#mss-ch_chwa03', ctx)).toEqual({ kind: 'place', id: 'mss-ch_chwa03' })
    for (const id of ['', 'A', '_a', 'a%20b', 'a.b', 'a'.repeat(81), 'a/b']) {
      expect(parseLink(`interestingrocks://place/${id}`, ctx), id).toEqual({ kind: 'unknown' })
      expect(parseLink(`https://interesting-rocks.org/map/#${id}`, ctx), id).toEqual({ kind: 'unknown' })
      expect(parseLink(`https://edwh.github.io/interesting-rocks/#${id}`, ctx), id).toEqual({ kind: 'unknown' })
    }
  })

  it('CU-LINK-05 the website link follows the configured website address, whose map is at /map/ [REQ-03]', () => {
    const c: LinkContext = { ...ctx, websiteUrl: 'https://example.org/rocks/' }
    expect(parseLink('https://example.org/rocks/map/#x1', c)).toEqual({ kind: 'place', id: 'x1' })
    expect(parseLink('https://interesting-rocks.org/map/#x1', c)).toEqual({ kind: 'unknown' })
  })

  it('CU-LINK-06 a different host or path on the website form is unknown, the home page\'s own anchors included [REQ-03]', () => {
    for (const u of [
      'https://evil.example.org/map/#abc',
      'https://interesting-rocks.org/#section-get',
      'https://interesting-rocks.org/other/#abc',
      'http://interesting-rocks.org/map/#abc',
      'https://interesting-rocks.org/map/',
      'https://edwh.github.io/other/#abc',
      'http://edwh.github.io/interesting-rocks/#abc',
      'https://edwh.github.io/interesting-rocks/',
    ]) {
      expect(parseLink(u, ctx), u).toEqual({ kind: 'unknown' })
    }
  })

  it('CU-LINK-15 links of the old website that people already hold still open the place, whatever the configured website [REQ-03]', () => {
    for (const c of [ctx, { ...ctx, websiteUrl: 'https://example.org/rocks/' }]) {
      for (const u of [
        'https://edwh.github.io/interesting-rocks/#abc-1',
        'https://edwh.github.io/interesting-rocks#abc-1',
        'https://edwh.github.io/interesting-rocks/index.html#abc-1',
      ]) {
        expect(parseLink(u, c), u).toEqual({ kind: 'place', id: 'abc-1' })
      }
    }
  })
})

describe('parseLink sign-in links', () => {
  it('CU-LINK-07 a sign-in link on the configured server host gives the token [REQ-07]', () => {
    expect(parseLink(`https://rocks.example.org/signin?t=${TOKEN}`, ctx)).toEqual({ kind: 'signin', token: TOKEN })
  })

  it('CU-LINK-08 a sign-in link on another host, or with no server configured, is unknown [REQ-07]', () => {
    expect(parseLink(`https://other.example.org/signin?t=${TOKEN}`, ctx)).toEqual({ kind: 'unknown' })
    expect(parseLink(`https://rocks.example.org/signin?t=${TOKEN}`, { ...ctx, serverUrl: '' })).toEqual({
      kind: 'unknown',
    })
  })

  it('CU-LINK-09 the token must be 16 to 200 of A-Z a-z 0-9 _ - and be present [REQ-07]', () => {
    const at = (t: string) => parseLink(`https://rocks.example.org/signin?t=${t}`, ctx)
    expect(at('a'.repeat(16)).kind).toBe('signin')
    expect(at('a'.repeat(200)).kind).toBe('signin')
    expect(at('a'.repeat(15))).toEqual({ kind: 'unknown' })
    expect(at('a'.repeat(201))).toEqual({ kind: 'unknown' })
    expect(at(`${'a'.repeat(16)}%2F`)).toEqual({ kind: 'unknown' })
    expect(at('')).toEqual({ kind: 'unknown' })
    expect(parseLink('https://rocks.example.org/signin', ctx)).toEqual({ kind: 'unknown' })
    expect(parseLink(`https://rocks.example.org/other?t=${TOKEN}`, ctx)).toEqual({ kind: 'unknown' })
  })

  it('CU-LINK-10 the host match includes the port and is not fooled by a lookalike [REQ-07]', () => {
    const c: LinkContext = { serverUrl: 'http://10.0.2.2:7411/', build: 'debug' }
    expect(parseLink(`http://10.0.2.2:7411/signin?t=${TOKEN}`, c)).toEqual({ kind: 'signin', token: TOKEN })
    expect(parseLink(`http://10.0.2.2:7412/signin?t=${TOKEN}`, c)).toEqual({ kind: 'unknown' })
    expect(parseLink(`https://rocks.example.org.evil.example/signin?t=${TOKEN}`, ctx)).toEqual({ kind: 'unknown' })
    expect(parseLink(`https://evil.example/signin?t=${TOKEN}#rocks.example.org`, ctx)).toEqual({ kind: 'unknown' })
  })
})

describe('parseLink debug links', () => {
  it('CU-LINK-11 a debug command with parameters is read outside release builds only [REQ-15]', () => {
    const u = 'interestingrocks://debug/open-layer?kind=card&x=a%20b'
    expect(parseLink(u, { ...ctx, build: 'debug' })).toEqual({
      kind: 'debug',
      command: 'open-layer',
      params: { kind: 'card', x: 'a b' },
    })
    expect(parseLink('interestingrocks://debug/reset', { ...ctx, build: 'e2e' })).toEqual({
      kind: 'debug',
      command: 'reset',
      params: {},
    })
    expect(parseLink(u, { ...ctx, build: 'release' })).toEqual({ kind: 'unknown' })
  })

  it('CU-LINK-12 anything else, including bad input, is unknown and never throws [REQ-03]', () => {
    const odd = [
      '',
      'not a url',
      'javascript:alert(1)',
      'interestingrocks://',
      'interestingrocks://settings',
      'interestingrocks://place',
      'interestingrocks://debug/',
      'interestingrocks://debug/BAD CMD',
      'interestingrocks://debug/x?a=%E0%A4%A',
      'https://example.org/',
      'x'.repeat(5000),
    ]
    for (const u of odd) expect(parseLink(u, { ...ctx, build: 'debug' }), u).toEqual({ kind: 'unknown' })
    expect(parseLink(undefined as unknown as string, ctx)).toEqual({ kind: 'unknown' })
  })

  it('CU-LINK-13 a parameter named __proto__ is kept as data and does not change the object [REQ-15]', () => {
    const r = parseLink('interestingrocks://debug/x?__proto__=1&a=2', { ...ctx, build: 'debug' })
    expect(r.kind).toBe('debug')
    if (r.kind === 'debug') {
      expect(Object.keys(r.params)).toEqual(['__proto__', 'a'])
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
    }
  })
})

describe('placeShareUrl', () => {
  it('CU-LINK-16 the website\'s page of a place, which a shared visit links to, is made and read back; another host, a bad id and a longer path are unknown [REQ-03]', () => {
    const url = placePageUrl('https://interesting-rocks.org/', 'mss-zz_test01')
    expect(url).toBe('https://interesting-rocks.org/place/mss-zz_test01')
    const ctx = { serverUrl: 'https://interesting-rocks.org', build: 'release' as const }
    expect(parseLink(url, ctx)).toEqual({ kind: 'place', id: 'mss-zz_test01' })
    expect(parseLink(`${url}/?fbclid=abc123`, ctx)).toEqual({ kind: 'place', id: 'mss-zz_test01' })
    for (const bad of ['https://example.org/place/angel-of-the-north', 'https://interesting-rocks.org/place/', 'https://interesting-rocks.org/place/A%20B', `${url}/preview.png`, url.replace('https', 'http')]) {
      expect(parseLink(bad, ctx), bad).toEqual({ kind: 'unknown' })
    }
  })

  it('CU-LINK-14 the share link is the website\'s map with the id as fragment, and parses back [REQ-03]', () => {
    const map = siteMapUrl(DEFAULT_WEBSITE_URL)
    expect(map).toBe('https://interesting-rocks.org/map/')
    expect(siteMapUrl('https://interesting-rocks.org')).toBe('https://interesting-rocks.org/map/')
    const u = placeShareUrl(map, 'abc-1')
    expect(u).toBe('https://interesting-rocks.org/map/#abc-1')
    expect(parseLink(u, ctx)).toEqual({ kind: 'place', id: 'abc-1' })
    expect(placeShareUrl('https://interesting-rocks.org/map', 'abc-1')).toBe('https://interesting-rocks.org/map/#abc-1')
  })
})
