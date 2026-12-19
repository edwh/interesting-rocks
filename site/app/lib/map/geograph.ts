// A Geograph photo shown on a place card, looked up when the card opens. Geograph's terms for this (their email to
// Edward, 19 December 2026): images up to 640 px may be shown from Geograph's own servers for non-commercial use with
// modest traffic; the image links to its photo page on geograph.org.uk; the credit is the contributor's name as the API
// gives it, with the title; the image address is used exactly as the API gives it; and photos are looked up as they are
// needed, not in a batch. The website has no adverts. The lookup is Geograph's oEmbed API, which turns a photo page
// address into the image address, title and contributor. Their API page asks a public web page to send its domain
// name as the key, not the key itself; that value is `geographKey` in the site's configuration (empty: no lookups, and
// the card keeps its plain link to the photo page).

export const GEOGRAPH_PAGE = /^https:\/\/www\.geograph\.org\.uk\/photo\/(\d+)$/
export const GEOGRAPH_LICENCE = 'CC BY-SA 2.0'
export const GEOGRAPH_LICENCE_URL = 'https://creativecommons.org/licenses/by-sa/2.0/'

export interface GeographPhoto {
  /** The image address, as the API gave it. */
  src: string
  /** The photo page on geograph.org.uk, which the image and the credit link to. */
  page: string
  title: string
  /** The contributor's own description (for the Society's photos, their survey notes: inscription, maker, date). */
  description: string
  /** The contributor's name, as the API gave it. */
  artist: string
  width?: number
  height?: number
}

/** The oEmbed address for a photo page. */
export function oembedUrl(page: string, key: string): string {
  const q = new URLSearchParams({ url: page, format: 'json', maxwidth: '640', maxheight: '640', key })
  return `https://api.geograph.org.uk/api/oembed?${q}`
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const size = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined
}

/** The photo from an oEmbed answer, or null when the answer is not a usable photo from Geograph. */
export function fromOembed(page: string, j: unknown): GeographPhoto | null {
  if (!GEOGRAPH_PAGE.test(page) || !j || typeof j !== 'object') return null
  const o = j as Record<string, unknown>
  const src = text(o.url)
  const artist = text(o.author_name)
  let host = ''
  try {
    const u = new URL(src)
    host = u.protocol === 'https:' || u.protocol === 'http:' ? u.hostname : ''
  } catch {
    return null
  }
  if (!(host === 'geograph.org.uk' || host.endsWith('.geograph.org.uk')) || !artist) return null
  // every Geograph photo is CC BY-SA 2.0; anything else would need a different credit, so it is not shown
  const licence = text(o.license_url)
  if (licence && !/^https?:\/\/creativecommons\.org\/licenses\/by-sa\/2\.0\/?$/.test(licence)) return null
  const description = text(o.description).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n')
  return { src, page, title: text(o.title), description, artist, width: size(o.width), height: size(o.height) }
}

const found = new Map<string, Promise<GeographPhoto | null>>()

/** Looks up a photo page's image once per page view; null when there is no key, or the lookup fails. */
export function lookUpGeograph(page: string, key: string, get: typeof fetch = fetch): Promise<GeographPhoto | null> {
  if (!key || !GEOGRAPH_PAGE.test(page)) return Promise.resolve(null)
  let p = found.get(page)
  if (!p) {
    p = get(oembedUrl(page, key), { credentials: 'omit', referrerPolicy: 'origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => fromOembed(page, j))
      .catch(() => null)
    found.set(page, p)
  }
  return p
}
