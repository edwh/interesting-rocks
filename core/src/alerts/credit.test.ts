import { describe, expect, it } from 'vitest'
import { cleanCredit, creditFor, fitCredit, sourceOf } from './credit'

describe('credit text (alerts.md 6.3 and 6.5)', () => {
  it('CU-ALERT-40 clean strips tags, collapses white space and trims [REQ-13]', () => {
    expect(cleanCredit('  <a href="https://x.example/u">A.  Person</a>\n\t<b>and</b>   Co ')).toBe('A. Person and Co')
    expect(cleanCredit('plain')).toBe('plain')
    expect(cleanCredit('<br/>')).toBe('')
    expect(cleanCredit('   ')).toBe('')
  })

  it('CU-ALERT-41 clean cuts at 80 characters [REQ-13]', () => {
    expect(cleanCredit('x'.repeat(100))).toBe('x'.repeat(80))
    expect(cleanCredit('y'.repeat(80))).toBe('y'.repeat(80))
  })

  it('CU-ALERT-42 the source is Geograph for a geograph.org.uk page and Wikimedia Commons otherwise [REQ-13]', () => {
    expect(sourceOf('https://www.geograph.org.uk/photo/123')).toBe('Geograph')
    expect(sourceOf('https://geograph.org.uk/photo/123')).toBe('Geograph')
    expect(sourceOf('https://commons.wikimedia.org/wiki/File:X.jpg')).toBe('Wikimedia Commons')
    expect(sourceOf('https://notgeograph.org.uk.example.com/x')).toBe('Wikimedia Commons')
    expect(sourceOf('')).toBe('Wikimedia Commons')
  })

  it('CU-ALERT-43 the credit names the artist, the licence and the source [REQ-13]', () => {
    const c = creditFor({ src: 's', page: 'https://commons.wikimedia.org/wiki/File:X.jpg', licence: 'CC BY-SA 4.0', artist: 'A. Person' })
    expect(c).toEqual({ artist: 'A. Person', licence: 'CC BY-SA 4.0', source: 'Wikimedia Commons', text: 'Photo: A. Person, CC BY-SA 4.0, via Wikimedia Commons' })
  })

  it('CU-ALERT-44 an empty artist or licence after cleaning gives no credit, so no picture [REQ-13]', () => {
    const base = { src: 's', page: 'p', licence: 'CC0', artist: 'A' }
    expect(creditFor({ ...base, artist: ' <i></i> ' })).toBeNull()
    expect(creditFor({ ...base, licence: '' })).toBeNull()
    expect(creditFor({ ...base, licence: '<b> </b>' })).toBeNull()
  })

  it('CU-ALERT-45 fit leaves a credit of 60 characters or fewer alone [REQ-13]', () => {
    const c = creditFor({ src: 's', page: 'https://www.geograph.org.uk/p', licence: 'CC BY-SA 2.0', artist: 'Jane Q Public' })
    expect(c).not.toBeNull()
    expect(c?.text).toBe('Photo: Jane Q Public, CC BY-SA 2.0, via Geograph')
    expect(fitCredit(c!)).toBe(c!.text)
  })

  it('CU-ALERT-46 fit cuts the artist, adds an ellipsis, and never cuts the licence [REQ-13]', () => {
    const c = creditFor({ src: 's', page: 'https://commons.wikimedia.org/wiki/File:X.jpg', licence: 'CC BY-SA 4.0', artist: 'A very long artist name that goes on and on and on' })!
    const fitted = fitCredit(c)
    expect(fitted.length).toBeLessThanOrEqual(60)
    expect(fitted.endsWith(', CC BY-SA 4.0, via Wikimedia Commons')).toBe(true)
    expect(fitted).toBe('Photo: A very long art…, CC BY-SA 4.0, via Wikimedia Commons')
    expect(fitted.length).toBe(60)
  })

  it('CU-ALERT-47 fit with a licence so long that no artist fits keeps the licence whole [REQ-13]', () => {
    const c = creditFor({ src: 's', page: 'p', licence: 'L'.repeat(70), artist: 'Someone' })!
    const fitted = fitCredit(c)
    expect(fitted).toContain('L'.repeat(70))
    expect(fitted).toContain('Photo: …, ')
  })
})
