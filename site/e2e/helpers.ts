// What the tests share: the real data, the hosts the site may use, and the answers given in place of the internet.
import type { BrowserContext, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SITE = join(dirname(fileURLToPath(import.meta.url)), '..')
export const REPO = join(SITE, '..')
export const OUT = join(SITE, '.output', 'public')
export const SITE_HOST = '127.0.0.1:7480'

export interface LayerFile { tier: number; file: string; count: number }
export interface LayerInfo {
  key: string; name: string; description: string; source: string; licence: string; attribution?: string
  defaultOn?: boolean; defaultAccess?: string; count: number; files: LayerFile[]
}
export interface PhotoInfo { src: string; page: string; license: string; artist: string }
export interface PlaceInfo { id: string; name: string; cat: string; ll: [number, number]; photos?: PhotoInfo[]; place?: string; wikidata?: string }

export const LAYERS: LayerInfo[] = JSON.parse(readFileSync(join(REPO, 'data/layers.json'), 'utf8'))
export const PLACE_TOTAL = LAYERS.reduce((n, l) => n + l.count, 0)
export const tier1Files = (l: LayerInfo) => l.files.filter((f) => f.tier === 1)
export const tier1Count = (l: LayerInfo) => tier1Files(l).reduce((n, f) => n + f.count, 0)
/** The layers the map starts with: on by default and not a large download. */
export const START_LAYERS = LAYERS.filter((l) => l.defaultOn && tier1Count(l) <= 5000)
export const START_TOTAL = START_LAYERS.reduce((n, l) => n + tier1Count(l), 0)
export const fmt = (n: number) => n.toLocaleString('en-GB')

const cache = new Map<string, PlaceInfo[]>()
/** A layer's real tier 1 places, from the repository's data files. */
export function tier1Places(key: string): PlaceInfo[] {
  if (!cache.has(key)) {
    const l = LAYERS.find((x) => x.key === key) as LayerInfo
    cache.set(key, tier1Files(l).flatMap((f) => JSON.parse(readFileSync(join(REPO, f.file), 'utf8')) as PlaceInfo[]))
  }
  return cache.get(key) as PlaceInfo[]
}

/** The hosts the map page may add to the site's own: the tile server and the photo servers (Wikimedia Commons). */
export const MAP_HOSTS = ['tile.openstreetmap.org', 'upload.wikimedia.org', 'thumb.wikimedia.org']

// a 1 by 1 picture stands in for every tile and photo, so the tests need no internet
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** Answers every request to a host other than the site, and returns the list of hosts asked (the site's own are not listed). */
export async function answerOutside(context: BrowserContext): Promise<string[]> {
  const asked: string[] = []
  await context.route(
    (url) => url.host !== SITE_HOST,
    (route) => {
      const host = new URL(route.request().url()).host
      asked.push(host)
      if (MAP_HOSTS.includes(host)) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
      return route.abort('blockedbyclient')
    },
  )
  return asked
}

/** Every host a page asked for, the site's own included. */
export function watchHosts(page: Page): Set<string> {
  const hosts = new Set<string>()
  page.on('request', (r) => {
    try {
      hosts.add(new URL(r.url()).host)
    } catch {
      // data: and blob: addresses have no host
    }
  })
  return hosts
}

export async function waitForMap(page: Page): Promise<void> {
  await page.locator('#map[data-ready="yes"]').waitFor()
}

export const SIZES = { phone: { width: 360, height: 740 }, desktop: { width: 1280, height: 800 } }
export const PAGES = ['/', '/map/', '/credits/', '/support/', '/no-such-page/']
