import { describe, expect, it } from 'vitest'
import { emailPieces, emailSplit } from './email'

describe('an email address on the screen (release check of 0.7.2: "…invali / d")', () => {
  it('AU-EMAIL-01 in a sentence it may break only after the @ and before a dot; the pieces join back to the address [REQ-07]', () => {
    expect(emailPieces('release.check.0712@example.invalid')).toEqual(['release', '.check', '.0712@', 'example', '.invalid'])
    expect(emailPieces('ann@example.co.uk')).toEqual(['ann@', 'example', '.co', '.uk'])
    for (const a of ['ann@example.co.uk', 'a.b.c@d.e', 'nodots@host', 'odd..dots@x.y.', '.lead@x', 'not an address']) {
      expect(emailPieces(a).join('')).toBe(a)
      expect(emailPieces(a).every((p) => p !== '')).toBe(true)
    }
    expect(emailPieces('')).toEqual([])
  })

  it('AU-EMAIL-02 in a row it is the name before the @ (which gives way first) and the @ with the domain; no @ is all name [REQ-07]', () => {
    expect(emailSplit('release.check.0712@example.invalid')).toEqual({ local: 'release.check.0712', domain: '@example.invalid' })
    expect(emailSplit('a@b@c.d')).toEqual({ local: 'a@b', domain: '@c.d' })
    expect(emailSplit('Not signed in')).toEqual({ local: 'Not signed in', domain: '' })
    expect(emailSplit('@x.y')).toEqual({ local: '', domain: '@x.y' })
  })
})
