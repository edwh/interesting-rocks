import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { normaliseEmail } from './email'
import { parseSignInLink } from './links'

interface EmailCase {
  name: string
  in: string
  out: string | null
}
interface LinkCase {
  name: string
  url: string
  token: string | null
}
const HOST = 'rocks.example.org'

describe('normaliseEmail', () => {
  const cases = readFixture<EmailCase[]>('auth/email-normalise.json')
  it('CU-AUTH-01 normaliseEmail matches email-normalise.json [REQ-07]', () => {
    expect(cases.length).toBeGreaterThan(50)
    for (const c of cases) expect(normaliseEmail(c.in), c.name).toBe(c.out)
  })

  it('CU-AUTH-02 a normalised address normalises to itself [REQ-07]', () => {
    for (const c of cases.filter((x) => x.out !== null)) expect(normaliseEmail(c.out!), c.name).toBe(c.out)
  })

  it('CU-AUTH-03 the address is never altered beyond case and spaces [REQ-07]', () => {
    expect(normaliseEmail('First.Last+Tag@Example.ORG')).toBe('first.last+tag@example.org')
  })

  it('CU-AUTH-04 anything that is not a string is refused [REQ-07]', () => {
    expect(normaliseEmail(undefined as unknown as string)).toBeNull()
    expect(normaliseEmail(null as unknown as string)).toBeNull()
    expect(normaliseEmail(5 as unknown as string)).toBeNull()
  })
})

describe('parseSignInLink', () => {
  const cases = readFixture<LinkCase[]>('auth/deep-links.json')
  it('CU-AUTH-10 parseSignInLink matches deep-links.json [REQ-07]', () => {
    expect(cases.length).toBeGreaterThan(50)
    for (const c of cases) expect(parseSignInLink(c.url, HOST), c.name).toBe(c.token)
  })

  it('CU-AUTH-11 the configured host is compared ignoring case and nothing else is accepted [REQ-07]', () => {
    const url = 'https://rocks.example.org/signin?t=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE'
    expect(parseSignInLink(url, 'ROCKS.example.ORG')).toBe('AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE')
    expect(parseSignInLink(url, 'example.org')).toBeNull()
    expect(parseSignInLink(url, '')).toBeNull()
  })

  it('CU-AUTH-12 a link built the way the server builds it is accepted [REQ-07]', () => {
    const token = 'k3v9x2abQ7mZ0pLs4TnY8cWd1RfHu6JeBaXoGi5VyN2'
    expect(parseSignInLink(`https://${HOST}/signin?t=${token}`, HOST)).toBe(token)
  })

  it('CU-AUTH-13 not a string, or a very long string, is refused without throwing [REQ-07]', () => {
    expect(parseSignInLink(undefined as unknown as string, HOST)).toBeNull()
    expect(parseSignInLink('https://rocks.example.org/signin?t=' + 'a'.repeat(100000), HOST)).toBeNull()
  })
})
