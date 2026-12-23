// What the tests share: the real data, the hosts the site may use, and the answers given in place of the internet.
import type { BrowserContext, Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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

/** The hosts the map page may add to the site's own: the tile server, the photo servers (Wikimedia Commons) and, with a
 *  Geograph key set, Geograph's photo API and picture server for the Milestone Society's records. */
export const MAP_HOSTS = ['tile.openstreetmap.org', 'upload.wikimedia.org', 'thumb.wikimedia.org', 'api.geograph.org.uk', 's0.geograph.org.uk']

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

/**
 * A scratch copy of the repository for scripts/site/build-site.sh, outside the repository: the script itself and the
 * given files beside it in scripts/site/ (such as android-store-url.txt), and the rest (site/, data/, core/, mobile/)
 * linked to the real folders. The address files are written only here, never in the repository.
 */
export function scriptCopy(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'site-script-'))
  mkdirSync(join(dir, 'scripts', 'site'), { recursive: true })
  copyFileSync(join(REPO, 'scripts', 'site', 'build-site.sh'), join(dir, 'scripts', 'site', 'build-site.sh'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'scripts', 'site', name), text)
  for (const d of ['site', 'data', 'core', 'mobile']) symlinkSync(join(REPO, d), join(dir, d))
  return dir
}

/** Runs the scratch copy's build-site.sh with no NUXT_PUBLIC_ value but those given. */
export function runScript(dir: string, args: string[], env: Record<string, string> = {}): { status: number; out: string; err: string } {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NUXT_PUBLIC_') && k !== 'SITE_OUT_DIR'))
  const r = spawnSync('bash', [join(dir, 'scripts', 'site', 'build-site.sh'), ...args], { env: { ...base, DISPLAY: '', ...env }, encoding: 'utf8', timeout: 180_000 })
  return { status: r.status ?? -1, out: r.stdout, err: r.stderr }
}

export const SIZES = { phone: { width: 360, height: 740 }, desktop: { width: 1280, height: 800 } }
export const PAGES = ['/', '/map/', '/credits/', '/support/', '/no-such-page/']

/**
 * Two made-up Milestone Society records. The Society's own data is used by permission and is never in the repository, so
 * the tests of the Society's cards add these to the milestones layer's tier 1 file as the browser fetches it
 * (addSocietyPlaces). One has only its Geograph photo page; the other has a photo of its own as well.
 */
export const SOCIETY_BARE = {
  id: 'mss-zz_test01', name: 'Milestone, Test Lane', kind: 'Milestone', place: 'Testham, Testshire', ll: [53.2184, -2.8372] as [number, number],
  about: 'On the verge by the lane to the church.', note: 'Last recorded by the Milestone Society in 2017.', url: 'https://www.geograph.org.uk/photo/5572557',
}
export const SOCIETY_PHOTOGRAPHED = {
  ...SOCIETY_BARE, id: 'mss-zz_test02', name: 'Milepost, Test Road', ll: [53.25, -2.9] as [number, number], url: 'https://www.geograph.org.uk/photo/5572558',
  photos: [{ src: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Test_milepost.jpg', page: 'https://commons.wikimedia.org/wiki/File:Test_milepost.jpg', license: 'CC BY-SA 4.0', artist: 'A. Walker' }],
}

/** Adds SOCIETY_BARE and SOCIETY_PHOTOGRAPHED to the milestones layer for every page of the context. */
export async function addSocietyPlaces(context: BrowserContext): Promise<void> {
  await context.route(/\/map\/data\/layers\/milestones-1\.json$/, async (route) => {
    const res = await route.fetch()
    const places = ((await res.json()) as { id: string }[]).filter((p) => !p.id.startsWith('mss-zz_'))
    await route.fulfill({ response: res, json: [...places, SOCIETY_BARE, SOCIETY_PHOTOGRAPHED] })
  })
}
