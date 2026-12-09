import { describe, expect, it } from 'vitest'
import { licenceUrl, photoCredit, photoUrl } from './photos'

describe('licenceUrl (WEB-071)', () => {
  it('CU-PHOTO-01 CC BY and CC BY-SA with a version link to the licence [REQ-13]', () => {
    expect(licenceUrl('CC BY 4.0')).toBe('https://creativecommons.org/licenses/by/4.0/')
    expect(licenceUrl('CC BY-SA 2.0')).toBe('https://creativecommons.org/licenses/by-sa/2.0/')
    expect(licenceUrl('CC BY-SA 2.5')).toBe('https://creativecommons.org/licenses/by-sa/2.5/')
  })
  it('CU-PHOTO-02 a port code after the version goes in the path, in lower case [REQ-13]', () => {
    expect(licenceUrl('CC BY-SA 3.0 de')).toBe('https://creativecommons.org/licenses/by-sa/3.0/de/')
    expect(licenceUrl('CC BY 2.0 UK')).toBe('https://creativecommons.org/licenses/by/2.0/uk/')
    expect(licenceUrl('CC BY-SA 3.0 rs')).toBe('https://creativecommons.org/licenses/by-sa/3.0/rs/')
  })
  it('CU-PHOTO-03 CC0 links to the deed, public domain to the mark [REQ-13]', () => {
    expect(licenceUrl('CC0')).toBe('https://creativecommons.org/publicdomain/zero/1.0/')
    expect(licenceUrl('CC0 1.0')).toBe('https://creativecommons.org/publicdomain/zero/1.0/')
    expect(licenceUrl('Public domain')).toBe('https://creativecommons.org/publicdomain/mark/1.0/')
    expect(licenceUrl('PD-old')).toBe('https://creativecommons.org/publicdomain/mark/1.0/')
  })
  it('CU-PHOTO-04 anything else is left unlinked [REQ-13]', () => {
    for (const other of ['GFDL', 'CC BY-NC 4.0', 'CC BY', 'All rights reserved', '', 'CC BY-SA 4.0 International']) expect(licenceUrl(other), other).toBeNull()
    expect(licenceUrl(null)).toBeNull()
    expect(licenceUrl(undefined)).toBeNull()
  })
  it('CU-PHOTO-05 every licence string the real data carries is recognised [REQ-13]', () => {
    const real = ['CC BY-SA 2.0', 'CC BY-SA 4.0', 'CC BY-SA 3.0', 'CC0', 'CC BY 2.0', 'Public domain', 'CC BY 4.0', 'CC BY 3.0', 'CC BY 2.5',
      'CC BY-SA 2.5', 'CC BY-SA 3.0 rs', 'CC BY-SA 3.0 de', 'CC BY 2.0 uk', 'CC BY-SA 3.0 nl', 'CC BY-SA 2.0 uk', 'CC BY-SA 3.0 at']
    for (const l of real) expect(licenceUrl(l), l).not.toBeNull()
  })
})

describe('photoCredit (WEB-071, D-DATA-05)', () => {
  const commons = { artist: 'Jane Doe', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:X.jpg' }
  it('CU-PHOTO-06 the credit has the artist and the host linked to the photo page and the licence linked to its text [REQ-13]', () => {
    expect(photoCredit(commons)).toEqual({
      artist: 'Jane Doe', artistHref: commons.page, licence: 'CC BY-SA 4.0', licenceHref: 'https://creativecommons.org/licenses/by-sa/4.0/',
      host: 'commons', hostHref: commons.page,
    })
  })
  it('CU-PHOTO-07 a Geograph page, on any of its hosts, is credited to Geograph [REQ-13]', () => {
    expect(photoCredit({ ...commons, page: 'https://www.geograph.org.uk/photo/123' }).host).toBe('geograph')
    expect(photoCredit({ ...commons, page: 'https://geograph.org.uk/photo/123' }).host).toBe('geograph')
    expect(photoCredit({ ...commons, page: 'https://www.geograph.org.uk:8080/photo/123?x=1' }).host).toBe('geograph')
    expect(photoCredit({ ...commons, page: 'https://notgeograph.org.uk.evil.example/p' }).host).toBe('commons')
  })
  it('CU-PHOTO-08 a page that is not a web address gives no links, but the credit text stays [REQ-13]', () => {
    const c = photoCredit({ ...commons, page: '' })
    expect(c.artistHref).toBeNull()
    expect(c.hostHref).toBeNull()
    expect(c.host).toBe('commons')
    expect(c.artist).toBe('Jane Doe')
  })
  it('CU-PHOTO-09 an unrecognised licence is shown without a link [REQ-13]', () => {
    expect(photoCredit({ ...commons, licence: 'GFDL' })).toMatchObject({ licence: 'GFDL', licenceHref: null })
  })
})

describe('photoUrl (D-DATA-06)', () => {
  const base = 'https://edwh.github.io/interesting-rocks/'
  it('CU-PHOTO-10 an https address is used as it is [REQ-03]', () => {
    expect(photoUrl(base, 'https://upload.wikimedia.org/a.jpg?x=1')).toBe('https://upload.wikimedia.org/a.jpg?x=1')
  })
  it('CU-PHOTO-11 a relative Geograph copy resolves against the public site (BUG-029) [REQ-03]', () => {
    expect(photoUrl(base, 'data/photos/geograph/12345.jpg')).toBe('https://edwh.github.io/interesting-rocks/data/photos/geograph/12345.jpg')
    expect(photoUrl(base, './data/photos/geograph/12345.jpg')).toBe('https://edwh.github.io/interesting-rocks/data/photos/geograph/12345.jpg')
    expect(photoUrl('https://edwh.github.io/interesting-rocks', 'data/p.jpg')).toBe('https://edwh.github.io/interesting-rocks/data/p.jpg')
  })
  it('CU-PHOTO-12 a root-relative path resolves against the site\'s origin [REQ-03]', () => {
    expect(photoUrl(base, '/x/y.jpg')).toBe('https://edwh.github.io/x/y.jpg')
  })
})
