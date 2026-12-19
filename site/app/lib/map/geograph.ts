// A Geograph photo shown on a place card, looked up when the card opens. Geograph's terms for this (their email to
// Edward, 19 December 2026): images up to 640 px may be shown from Geograph's own servers for non-commercial use with
// modest traffic; the image links to its photo page on geograph.org.uk; the credit is the one the API gives in its
// realname field, with the title; the image address is used exactly as the API gives it; and photos are looked up as
// they are needed, not in a batch. The website has no adverts. The lookup is Geograph's photo API
// (api.geograph.org.uk/api/photo/<id>/<key>), whose answer gives the image as its server and path. Their API page asks a
// public web page to send its domain name as the key, not the key itself; that value is `geographKey` in the site's
// configuration (empty: no lookups, and the card keeps its plain link to the photo page).

export const GEOGRAPH_PAGE = /^https:\/\/www\.geograph\.org\.uk\/photo\/(\d+)$/
export const GEOGRAPH_LICENCE = 'CC BY-SA 2.0'
export const GEOGRAPH_LICENCE_URL = 'https://creativecommons.org/licenses/by-sa/2.0/'

export interface GeographPhoto {
  /** The image address, as the API gave it (its server and path). */
  src: string
  /** The photo page on geograph.org.uk, which the image and the credit link to. */
  page: string
  title: string
  /** The contributor's own description (for the Society's photos, their survey notes: inscription, maker, date). */
  description: string
  /** The credit, from the API's realname field. */
  artist: string
  width?: number
  height?: number
}

/** The photo API's address for a photo page, or '' when it is not a Geograph photo page. */
export function photoApiUrl(page: string, key: string): string {
  const id = GEOGRAPH_PAGE.exec(page)?.[1]
  return id ? `https://api.geograph.org.uk/api/photo/${id}/${encodeURIComponent(key)}?format=json` : ''
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const size = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined
}

/** The photo from the photo API's answer, or null when the answer is not a usable photo from Geograph. */
export function fromPhotoApi(page: string, j: unknown): GeographPhoto | null {
  if (!GEOGRAPH_PAGE.test(page) || !j || typeof j !== 'object') return null
  const o = j as Record<string, unknown>
  const server = text(o.imgserver)
  const path = text(o.image)
  const artist = text(o.realname)
  if (!/^https:\/\/([a-z0-9-]+\.)*geograph\.org\.uk$/.test(server) || !/^\/[A-Za-z0-9_./-]+\.jpe?g$/.test(path) || path.includes('..') || path.includes('//')) return null
  if (!artist) return null
  const dims = Array.isArray(o.sizeinfo) ? o.sizeinfo : []
  // the Society's own id line repeats what the card already shows
  const description = text(o.comment).replace(/\r\n?/g, '\n').replace(/^\s*Milestone Society National ID:.*$/gim, '').replace(/\n{3,}/g, '\n\n').trim()
  return { src: server + path, page, title: text(o.title), description, artist, width: size(dims[0]), height: size(dims[1]) }
}

const found = new Map<string, Promise<GeographPhoto | null>>()

/** Looks up a photo page's image once per page view; null when there is no key, or the lookup fails. */
export function lookUpGeograph(page: string, key: string, get: typeof fetch = fetch): Promise<GeographPhoto | null> {
  const url = key ? photoApiUrl(page, key) : ''
  if (!url) return Promise.resolve(null)
  let p = found.get(page)
  if (!p) {
    p = get(url, { credentials: 'omit', referrerPolicy: 'origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => fromPhotoApi(page, j))
      .catch(() => null)
    found.set(page, p)
  }
  return p
}
