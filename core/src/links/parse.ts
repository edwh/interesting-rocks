import { DEFAULT_WEBSITE_URL } from '../config/resolve'
import type { BuildKind } from '../config/types'
import { PLACE_ID } from '../places/id'

export type ParsedLink =
  | { kind: 'place'; id: string }
  | { kind: 'signin'; token: string }
  | { kind: 'debug'; command: string; params: Record<string, string> }
  | { kind: 'unknown' }

export interface LinkContext {
  /** The configured server address ('' when none). */
  serverUrl: string
  build: BuildKind
  /** Defaults to the project's website. */
  websiteUrl?: string
  /** Defaults to "interestingrocks". */
  scheme?: string
}

export const DEFAULT_LINK_SCHEME = 'interestingrocks'
const DEFAULT_WEBSITE = DEFAULT_WEBSITE_URL
/**
 * Where the website was before interesting-rocks.org: its map was the page itself, `#<id>` opening a place. People still
 * hold such links (shared from the app up to 0.2.0, and from the old site), so they open the place whatever the build's
 * website address.
 */
const OLD_WEBSITE_MAPS = ['https://edwh.github.io/interesting-rocks/']
const MAX_LINK_LENGTH = 2048

const TOKEN = /^[A-Za-z0-9_-]{16,200}$/
const COMMAND = /^[a-z][a-z0-9-]{0,40}$/

const UNKNOWN: ParsedLink = { kind: 'unknown' }

interface Parts {
  scheme: string
  authority: string
  path: string
  query: string | null
  fragment: string | null
}

function split(url: string): Parts | null {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(url)
  if (!m) return null
  return {
    scheme: (m[1] ?? '').toLowerCase(),
    authority: (m[2] ?? '').toLowerCase(),
    path: m[3] ?? '',
    query: m[4] ?? null,
    fragment: m[5] ?? null,
  }
}

/** A path without a trailing slash and without a trailing index.html, so the forms of the website compare equal. */
function siteRoot(path: string): string {
  return path.replace(/\/index\.html$/, '').replace(/\/+$/, '')
}

/** Decoded query pairs in order; null when a pair is not valid percent-encoding. */
function queryPairs(query: string | null): [string, string][] | null {
  if (query === null || query === '') return []
  const out: [string, string][] = []
  for (const part of query.split('&')) {
    if (part === '') continue
    const eq = part.indexOf('=')
    const rawKey = eq < 0 ? part : part.slice(0, eq)
    const rawVal = eq < 0 ? '' : part.slice(eq + 1)
    try {
      out.push([decodeURIComponent(rawKey), decodeURIComponent(rawVal.replace(/\+/g, ' '))])
    } catch {
      return null
    }
  }
  return out
}

/** Reads a link the system opened the app with, or one the person tapped. Never throws. */
export function parseLink(url: string, ctx: LinkContext): ParsedLink {
  if (typeof url !== 'string' || url === '' || url.length > MAX_LINK_LENGTH) return UNKNOWN
  const p = split(url)
  if (!p) return UNKNOWN

  const appScheme = (ctx.scheme ?? DEFAULT_LINK_SCHEME).toLowerCase()
  if (p.scheme === appScheme) return parseAppLink(p, ctx)

  if (p.scheme === 'https') {
    const maps = [siteMapUrl(ctx.websiteUrl ?? DEFAULT_WEBSITE), ...OLD_WEBSITE_MAPS].map(split)
    if (p.query === null && maps.some((m) => m !== null && p.authority === m.authority && siteRoot(p.path) === siteRoot(m.path))) {
      return p.fragment !== null && PLACE_ID.test(p.fragment) ? { kind: 'place', id: p.fragment } : UNKNOWN
    }
  }

  // The website's page of one place, which a shared visit links to (ux.md S-29).
  const shared = p.scheme === 'https' ? /^\/place\/([^/]+)\/?$/.exec(p.path)?.[1] : undefined
  if (shared !== undefined && p.authority === split(ctx.websiteUrl ?? DEFAULT_WEBSITE)?.authority) {
    return PLACE_ID.test(shared) ? { kind: 'place', id: shared } : UNKNOWN
  }

  const server = ctx.serverUrl === '' ? null : split(ctx.serverUrl)
  if (server && p.scheme === server.scheme && p.authority === server.authority) {
    if (p.scheme === 'http' && ctx.build === 'release') return UNKNOWN
    if (p.path !== `${server.path.replace(/\/+$/, '')}/signin`) return UNKNOWN
    const pairs = queryPairs(p.query)
    const token = pairs?.find(([k]) => k === 't')?.[1]
    return token !== undefined && TOKEN.test(token) ? { kind: 'signin', token } : UNKNOWN
  }
  return UNKNOWN
}

function parseAppLink(p: Parts, ctx: LinkContext): ParsedLink {
  const rest = p.path.replace(/^\//, '').replace(/\/$/, '')
  if (p.authority === 'place') {
    return PLACE_ID.test(rest) ? { kind: 'place', id: rest } : UNKNOWN
  }
  if (p.authority === 'debug') {
    if (ctx.build === 'release' || !COMMAND.test(rest)) return UNKNOWN
    const pairs = queryPairs(p.query)
    if (pairs === null) return UNKNOWN
    return { kind: 'debug', command: rest, params: Object.fromEntries(pairs) }
  }
  return UNKNOWN
}

/** The website's map page: `<website>/map/`, where `#<place id>` opens a place (the live site, December 2026). */
export function siteMapUrl(websiteUrl: string): string {
  return `${websiteUrl.replace(/\/+$/, '')}/map/`
}

/**
 * The website's page of one place, `<website>/place/<id>`: what a shared visit links to. It works without the app, and it is
 * the address whose preview Facebook and the rest can draw; after a `#`, as on the map, the place is not sent to them.
 */
export function placePageUrl(websiteUrl: string, id: string): string {
  return `${websiteUrl.replace(/\/+$/, '')}/place/${id}`
}

/** The website's map (`siteMapUrl`) open at one place. */
export function placeShareUrl(mapUrl: string, id: string): string {
  return `${mapUrl.replace(/\/+$/, '')}/#${id}`
}
