// The credit line of a picture (alerts.md 6.3, 6.5). A picture is never shown without the photographer and
// the licence, so a photo whose artist or licence is empty after cleaning gives no credit and no picture.
import { POLICY } from './policy'
import type { AlertPhoto } from './types'

export interface Credit {
  artist: string
  licence: string
  source: 'Geograph' | 'Wikimedia Commons'
  /** The whole credit: "Photo: {artist}, {licence}, via {source}". */
  text: string
}

const MAX_CLEAN = 80

/** Strips tags, collapses white space, trims, and cuts at 80 characters. */
export function cleanCredit(raw: string): string {
  const stripped = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  return stripped.length > MAX_CLEAN ? stripped.slice(0, MAX_CLEAN) : stripped
}

/** "Geograph" when the page's host is geograph.org.uk or a subdomain of it, else "Wikimedia Commons". */
export function sourceOf(page: string): 'Geograph' | 'Wikimedia Commons' {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:@]*)/i.exec(page)
  const host = m ? (m[1] as string).toLowerCase() : ''
  return host === 'geograph.org.uk' || host.endsWith('.geograph.org.uk') ? 'Geograph' : 'Wikimedia Commons'
}

export function creditFor(photo: AlertPhoto): Credit | null {
  const artist = cleanCredit(photo.artist)
  const licence = cleanCredit(photo.licence)
  if (artist === '' || licence === '') return null
  const source = sourceOf(photo.page)
  return { artist, licence, source, text: `Photo: ${artist}, ${licence}, via ${source}` }
}

/** The credit drawn on the picture: at most 60 characters by cutting the artist and adding "…". The licence is never cut. */
export function fitCredit(c: Credit): string {
  const max = POLICY.picture.creditMaxChars
  if (c.text.length <= max) return c.text
  const rest = `, ${c.licence}, via ${c.source}`
  const room = max - 'Photo: '.length - rest.length
  const artist = room <= 1 ? '…' : c.artist.slice(0, room - 1) + '…'
  return `Photo: ${artist}${rest}`
}
