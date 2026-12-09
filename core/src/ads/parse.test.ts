import { describe, expect, it } from 'vitest'
import valid from '../../fixtures/ads/valid.json' with { type: 'json' }
import mixed from '../../fixtures/ads/mixed.json' with { type: 'json' }
import mixedExpected from '../../fixtures/ads/mixed.expected.json' with { type: 'json' }
import { MAX_ADS, adImageUrl, charLength, isDay, isHttpsUrl, isImagePath, isPlainText, parseAdList, readAd } from './parse'

const entry = (over: Record<string, unknown> = {}) => ({ id: 'a', advertiser: 'Someone', title: 'A title', url: 'https://a.example.org/', ...over })
const list = (ads: unknown[]) => JSON.stringify({ v: 1, ads })

describe('reading ads.json', () => {
  it('CU-ADS-01 the valid fixture gives every entry, in order, with unknown fields left out [REQ-18]', () => {
    const r = parseAdList(JSON.stringify(valid))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.ads.map((a) => a.id)).toEqual(['stone-walks', 'tea-room', 'winter-talks'])
    expect(r.dropped).toEqual([])
    expect(r.ignored).toBe(0)
    expect(r.ads[0]).toEqual({
      id: 'stone-walks',
      advertiser: 'Dale Stone Walks',
      title: 'Guided walks to the dry-stone sculptures',
      text: 'Small groups, every Saturday from April. Boots needed, no experience.',
      url: 'https://walks.example.org/sculpture-trail?from=app',
      image: 'ads/stone-walks.png',
    })
    expect(r.ads[1]).toEqual({ id: 'tea-room', advertiser: 'The Old Quarry Tea Room', title: 'Cake and a view of the quarry', url: 'https://tearoom.example.org/' })
    expect(Object.keys(r.ads[2] as object)).not.toContain('colour')
    expect(r.ads[2]?.from).toBe('2026-12-01')
    expect(r.ads[2]?.until).toBe('2027-02-28')
  })

  it('CU-ADS-02 a bad entry is dropped with its reason and never spoils the others; only the first 20 are read [REQ-18]', () => {
    const r = parseAdList(JSON.stringify(mixed))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.ads.map((a) => a.id)).toEqual(mixedExpected.ids)
    expect(r.dropped).toEqual(mixedExpected.dropped)
    expect(r.ignored).toBe(mixedExpected.ignored)
    expect(MAX_ADS).toBe(20)
  })

  it('CU-ADS-03 a list that is not JSON, not a list or of another version is not read at all [REQ-18]', () => {
    expect(parseAdList('<html>404</html>')).toEqual({ ok: false, reason: 'not_json' })
    expect(parseAdList('')).toEqual({ ok: false, reason: 'not_json' })
    expect(parseAdList('[]')).toEqual({ ok: false, reason: 'not_a_list' })
    expect(parseAdList('null')).toEqual({ ok: false, reason: 'not_a_list' })
    expect(parseAdList(JSON.stringify({ v: 1 }))).toEqual({ ok: false, reason: 'not_a_list' })
    expect(parseAdList(JSON.stringify({ v: 1, ads: {} }))).toEqual({ ok: false, reason: 'not_a_list' })
    expect(parseAdList(JSON.stringify({ v: 2, ads: [entry()] }))).toEqual({ ok: false, reason: 'unknown_version' })
    expect(parseAdList(JSON.stringify({ ads: [entry()] }))).toEqual({ ok: false, reason: 'unknown_version' })
    expect(parseAdList(list([]))).toEqual({ ok: true, ads: [], dropped: [], ignored: 0 })
  })

  it('CU-ADS-04 id and advertiser are short plain text [REQ-18]', () => {
    expect(readAd(entry({ id: 'x'.repeat(40) }))).toMatchObject({ id: 'x'.repeat(40) })
    expect(readAd(entry({ id: 'x'.repeat(41) }))).toBe('id')
    expect(readAd(entry({ id: '' }))).toBe('id')
    expect(readAd(entry({ id: 7 }))).toBe('id')
    expect(readAd(entry({ id: '-lead' }))).toBe('id')
    expect(readAd(entry({ id: 'spring.2027_a-b' }))).toMatchObject({ id: 'spring.2027_a-b' })
    expect(readAd(entry({ advertiser: 'y'.repeat(40) }))).toMatchObject({ advertiser: 'y'.repeat(40) })
    expect(readAd(entry({ advertiser: 'y'.repeat(41) }))).toBe('advertiser')
    expect(readAd(entry({ advertiser: '  Trimmed  ' }))).toMatchObject({ advertiser: 'Trimmed' })
    expect(readAd(entry({ advertiser: 'Two\nlines' }))).toBe('advertiser')
    expect(readAd(entry({ advertiser: 'Emoji \u{1F600}' }))).toBe('advertiser')
    expect(readAd(entry({ advertiser: 'Hebrew א' }))).toBe('advertiser')
  })

  it('CU-ADS-05 the title is 1 to 60 characters and the text at most 90, counted in characters [REQ-18]', () => {
    expect(readAd(entry({ title: 't'.repeat(60) }))).toMatchObject({ title: 't'.repeat(60) })
    expect(readAd(entry({ title: 't'.repeat(61) }))).toBe('title')
    expect(readAd(entry({ title: 'é'.repeat(60) }))).toMatchObject({ title: 'é'.repeat(60) })
    expect(readAd(entry({ title: '' }))).toBe('title')
    expect(readAd(entry({ title: undefined }))).toBe('title')
    expect(readAd(entry({ text: 'x'.repeat(90) }))).toMatchObject({ text: 'x'.repeat(90) })
    expect(readAd(entry({ text: 'x'.repeat(91) }))).toBe('text')
    expect(readAd(entry({ text: 12 }))).toBe('text')
    // an empty text is the same as none
    expect(readAd(entry({ text: '  ' }))).toEqual(entry())
    expect(readAd(entry({ text: null }))).toEqual(entry())
  })

  it('CU-ADS-06 the address is https to a named host, with no user name, spaces or other characters [REQ-18]', () => {
    expect(isHttpsUrl('https://a.example.org')).toBe(true)
    expect(isHttpsUrl('https://a.example.org:8443/p/q?x=1&y=2#z')).toBe(true)
    expect(isHttpsUrl('http://a.example.org/')).toBe(false)
    expect(isHttpsUrl('HTTPS://a.example.org/')).toBe(false)
    expect(isHttpsUrl('https://localhost/')).toBe(false)
    expect(isHttpsUrl('https://a.example.org/with space')).toBe(false)
    expect(isHttpsUrl('https://user:pw@a.example.org/')).toBe(false)
    expect(isHttpsUrl('https://a.example.org/café')).toBe(false)
    expect(isHttpsUrl('mailto:a@example.org')).toBe(false)
    expect(isHttpsUrl('https://a.example.org/' + 'p'.repeat(600))).toBe(false)
    expect(isHttpsUrl(undefined)).toBe(false)
    // the address is kept exactly as written
    expect(readAd(entry({ url: 'https://A.example.org/Path?utm=none' }))).toMatchObject({ url: 'https://A.example.org/Path?utm=none' })
  })

  it('CU-ADS-07 a picture is a plain path under the data address, never another host [REQ-18]', () => {
    expect(isImagePath('ads/a.png')).toBe(true)
    expect(isImagePath('a.JPG')).toBe(true)
    expect(isImagePath('ads/2027/spring_b-1.webp')).toBe(true)
    expect(isImagePath('https://x.example.net/a.png')).toBe(false)
    expect(isImagePath('//x.example.net/a.png')).toBe(false)
    expect(isImagePath('/ads/a.png')).toBe(false)
    expect(isImagePath('../a.png')).toBe(false)
    expect(isImagePath('ads/../a.png')).toBe(false)
    expect(isImagePath('ads/.hidden.png')).toBe(false)
    expect(isImagePath('ads/a.png?track=1')).toBe(false)
    expect(isImagePath('ads/a.svg')).toBe(false)
    expect(isImagePath('ads\\a.png')).toBe(false)
    expect(isImagePath('')).toBe(false)
    expect(readAd(entry({ image: 'x.gif' }))).toBe('image')
    expect(adImageUrl('https://data.example.org/data/', 'ads/a.png')).toBe('https://data.example.org/data/ads/a.png')
    expect(adImageUrl('https://data.example.org/data', 'ads/a.png')).toBe('https://data.example.org/data/ads/a.png')
  })

  it('CU-ADS-08 from and until are real days, and from is not after until [REQ-18]', () => {
    expect(isDay('2026-12-09')).toBe(true)
    expect(isDay('2028-02-29')).toBe(true)
    expect(isDay('2027-02-29')).toBe(false)
    expect(isDay('2100-02-29')).toBe(false)
    expect(isDay('2000-02-29')).toBe(true)
    expect(isDay('2026-13-01')).toBe(false)
    expect(isDay('2026-04-31')).toBe(false)
    expect(isDay('2026-1-1')).toBe(false)
    expect(readAd(entry({ from: '2026-12-09', until: '2026-12-09' }))).toMatchObject({ from: '2026-12-09', until: '2026-12-09' })
    expect(readAd(entry({ from: '2026-12-10', until: '2026-12-09' }))).toBe('dates_reversed')
    expect(readAd(entry({ from: 20261209 }))).toBe('from')
  })

  it('CU-ADS-09 plain text is what the fonts carry, without markup or control characters [REQ-18]', () => {
    expect(isPlainText('Café – £3, 50% off € and −')).toBe(true)
    expect(isPlainText('tab\there')).toBe(false)
    expect(isPlainText('a<b')).toBe(false)
    expect(isPlainText('line sep')).toBe(false)
    expect(isPlainText('\u0085')).toBe(false)
    expect(charLength('\u{1F600}ab')).toBe(3)
  })
})
