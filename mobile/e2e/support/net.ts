// The network from a browser test's point of view (testing.md 4.5 `network`). No test code lives here.
// The app under test talks to its own address (the static host: on a phone these are the app's own files) and, when
// online, to two third parties: OpenStreetMap for the map's tiles and Wikimedia for photos. A test answers those two
// itself, so nothing real is ever fetched, and it can say exactly what the app asked for. Switching off makes the
// browser say it is offline and refuses every third-party address, remembering that it was asked.
import type { BrowserContext, Page } from '@playwright/test'
import { hostRequests } from './harness'

/** A one-pixel picture, so a tile or a photo "loads". */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

export const isLocal = (url: URL): boolean => url.hostname === '127.0.0.1' || url.hostname === 'localhost'

export interface Network {
  /** Third-party addresses asked for while the network was on (answered with a picture). */
  answered: string[]
  /** Third-party addresses asked for while the network was off (refused). */
  refused: string[]
  /** The browser says it is offline and no third party answers. Fires the page's `offline` event. */
  off(page: Page): Promise<void>
  /** Undoes `off`; fires `online`. */
  on(page: Page): Promise<void>
}

async function setOnLine(page: Page, online: boolean): Promise<void> {
  await page.evaluate((on) => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on })
    window.dispatchEvent(new Event(on ? 'online' : 'offline'))
  }, online)
}

/** Takes over every request that is not to the app's own address. Call before the app starts. */
export async function controlNetwork(context: BrowserContext): Promise<Network> {
  const net: Network = {
    answered: [],
    refused: [],
    off: async (page) => {
      isOff = true
      await setOnLine(page, false)
    },
    on: async (page) => {
      isOff = false
      await setOnLine(page, true)
    },
  }
  let isOff = false
  await context.route(
    (url) => !isLocal(url),
    (route) => {
      const url = route.request().url()
      if (isOff) {
        net.refused.push(url)
        return route.abort('internetdisconnected')
      }
      net.answered.push(url)
      return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL })
    },
  )
  return net
}

/** The requests to the host that belong to a server or the data address: nothing of these may leave an offline phone. */
export async function serverRequests(page: Page): Promise<string[]> {
  return (await hostRequests(page)).map((r) => r.path).filter((p) => /^\/(v1|__data__|signin|review|p)\//.test(p))
}

/** Tiles of OpenStreetMap among the addresses. */
export const tilesOf = (urls: string[]): string[] => urls.filter((u) => /^https:\/\/[a-z.]*tile\.openstreetmap\.org\//.test(u))

/** The zoom of each OpenStreetMap tile address. */
export const tileZooms = (urls: string[]): number[] => tilesOf(urls).map((u) => Number(/openstreetmap\.org\/(\d+)\//.exec(u)?.[1]))

/** What a person must never see on a screen (ux.md S-24). */
export const RAW_WORDS = /Failed to fetch|undefined|\[object|NaN|\bnull\b/

/** The text the page shows, all of it. */
export async function pageText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText)
}
