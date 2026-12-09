/**
 * The link for a photo's licence name (mirrors `licenceUrl` in `js/modal.js`): CC BY and CC BY-SA with a version and
 * an optional port code, CC0, public domain. Null for anything else, which is then shown as text.
 */
export function licenceUrl(licence: string | null | undefined): string | null {
  const l = licence ?? ''
  const cc = /^CC BY(-SA)? (\d\.\d)(?: ([a-z]{2}))?$/i.exec(l)
  if (cc) return `https://creativecommons.org/licenses/by${cc[1] ? '-sa' : ''}/${cc[2]}/${cc[3] ? `${cc[3].toLowerCase()}/` : ''}`
  if (/^CC0/i.test(l)) return 'https://creativecommons.org/publicdomain/zero/1.0/'
  if (/^(Public domain|PD)/i.test(l)) return 'https://creativecommons.org/publicdomain/mark/1.0/'
  return null
}

export interface PhotoCreditInput {
  artist: string
  licence: string
  /** The photo's page on its host. */
  page: string
}

/** The credit line as data: "Photo: {artist}, {licence}, via {host}" with the three parts linked (WEB-071). */
export interface PhotoCredit {
  artist: string
  artistHref: string | null
  licence: string
  licenceHref: string | null
  /** The catalogue key is `card.host.<host>`. */
  host: 'geograph' | 'commons'
  hostHref: string | null
}

export function photoCredit(p: PhotoCreditInput): PhotoCredit {
  const web = /^https?:\/\/([^/?#:]+)/i.exec(p.page)
  const host = web && /(^|\.)geograph\.org\.uk$/i.test(web[1] as string) ? 'geograph' : 'commons'
  const href = web ? p.page : null
  return { artist: p.artist, artistHref: href, licence: p.licence, licenceHref: licenceUrl(p.licence), host, hostHref: href }
}

/**
 * The address to load a photo from: an absolute one as it is, a relative one (the Geograph copies kept on the
 * public site) resolved against `photoBase` (data.md D-DATA-06). The app never rewrites thumbnail widths.
 */
export function photoUrl(photoBase: string, src: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return src
  const origin = /^[a-z][a-z0-9+.-]*:\/\/[^/]+/i.exec(photoBase)?.[0] ?? ''
  if (src.startsWith('/')) return origin + src
  const base = photoBase.endsWith('/') ? photoBase : `${photoBase}/`
  return base + src.replace(/^\.\//, '')
}
