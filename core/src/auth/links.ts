// The sign-in link (api.md D-API-11 and D-API-16, fixtures/auth/deep-links.json): https, the configured host, path
// /signin (one trailing slash allowed), no userinfo, port or fragment, exactly one `t` parameter of 43 base64url
// characters. Written without URL so it behaves the same on every platform.

const MAX_LENGTH = 2048
const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** The 43-character token of a sign-in link for `host`, or null for anything else. Never throws. */
export function parseSignInLink(url: string, host: string): string | null {
  if (typeof url !== 'string' || typeof host !== 'string' || host === '' || url.length > MAX_LENGTH) return null
  const m = /^([A-Za-z]+):\/\/([^/?#]*)(\/[^?#]*)?(?:\?([^#]*))?(#.*)?$/.exec(url)
  if (!m) return null
  const [, scheme, authority, path = '', query, fragment] = m
  if (scheme!.toLowerCase() !== 'https') return null
  if (fragment !== undefined) return null
  if (authority!.toLowerCase() !== host.toLowerCase()) return null
  if (path !== '/signin' && path !== '/signin/') return null
  if (query === undefined) return null
  let token: string | null = null
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=')
    const key = eq < 0 ? pair : pair.slice(0, eq)
    if (key !== 't') continue
    if (token !== null) return null // t twice, whatever the values
    token = eq < 0 ? '' : pair.slice(eq + 1)
  }
  return token !== null && TOKEN.test(token) ? token : null
}
