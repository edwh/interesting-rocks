// Helpers every browser test uses (testing.md 4.5). No test code lives here. The beacons are the app's own console
// lines (`IR_BEACON {...}`), read with page.on('console'), so a test waits for a fact the app announced and never sleeps.
import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

export interface Beacon {
  name: string
  t: number
  [key: string]: string | number | boolean
}

const PREFIX = 'IR_BEACON '
const seen = new WeakMap<Page, Beacon[]>()

/** The test seam object a test installs before the app loads (the shape of mobile/app/lib/testhooks.ts). */
export interface Hooks {
  /** Delays shortened for the test; a value left out stays the production one. */
  delays?: Record<string, number | number[]>
  config?: Record<string, string>
  keepDb?: boolean
  noBeacon?: boolean
}

export interface StartOptions {
  hooks?: Hooks
  /** Where to go: a hash route such as '/settings'. Default: the map. */
  path?: string
  /** Wait for stage A to finish ('app-ready'); false to look at the start screen yourself. */
  waitReady?: boolean
}

/** Collects every beacon the page prints. Called once per page, by startApp. */
export function collectBeacons(page: Page): Beacon[] {
  const existing = seen.get(page)
  if (existing) return existing
  const list: Beacon[] = []
  seen.set(page, list)
  page.on('console', (msg) => {
    const text = msg.text()
    if (!text.startsWith(PREFIX)) return
    try {
      list.push(JSON.parse(text.slice(PREFIX.length)) as Beacon)
    } catch {
      // a malformed beacon is a bug the test below will notice as a missing beacon
    }
  })
  return list
}

export function beaconsOf(page: Page): Beacon[] {
  return seen.get(page) ?? []
}

/** Waits for a named beacon (polling the captured list, with a deadline) and returns it. */
export async function waitBeacon(page: Page, name: string, timeoutMs = 15_000): Promise<Beacon> {
  let found: Beacon | undefined
  try {
    await expect
      .poll(
        () => {
          found = beaconsOf(page).find((b) => b.name === name)
          return found !== undefined
        },
        { timeout: timeoutMs },
      )
      .toBe(true)
  } catch (e) {
    const seenNames = beaconsOf(page).map((b) => b.name).join(', ') || 'none'
    throw new Error(`waiting for the "${name}" beacon; seen: ${seenNames}\n${e instanceof Error ? e.message : String(e)}`)
  }
  return found as Beacon
}

/**
 * Installs window.__IR_TEST__ before the app loads, goes to the page and waits for the app to be ready. The hooks are
 * serialised into the page, so they can hold numbers, strings and plain objects (a fake clock is made in the page
 * through `adapters` by tests that need one).
 */
export async function startApp(page: Page, o: StartOptions = {}): Promise<Beacon[]> {
  const beacons = collectBeacons(page)
  await page.addInitScript((hooks) => {
    ;(window as unknown as { __IR_TEST__: unknown }).__IR_TEST__ = hooks
  }, o.hooks ?? {})
  await page.goto(`/#${o.path ?? '/'}`)
  if (o.waitReady !== false) await waitBeacon(page, 'app-ready')
  return beacons
}

/** The seam's handles after start-up, evaluated in the page. */
export async function api<T>(page: Page, fn: (api: unknown) => T | Promise<T>): Promise<T> {
  return page.evaluate(`(${fn.toString()})(window.__IR_TEST__.api)`) as Promise<T>
}

/** As `api`, with a value passed in (the function itself runs in the page and cannot see the test's variables). */
export async function apiWith<A, T>(page: Page, fn: (api: unknown, arg: A) => T | Promise<T>, arg: A): Promise<T> {
  return page.evaluate(
    ({ src, value }) => (0, eval)(src)((window as unknown as { __IR_TEST__: { api: unknown } }).__IR_TEST__.api, value),
    { src: `(${fn.toString()})`, value: arg },
  ) as Promise<T>
}

/** Navigates through the router. After set-up a page.goto would reload and empty the in-memory databases. */
export async function nav(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => (window as unknown as { __IR_TEST__: { api: { router: { push(p: string): Promise<void> } } } }).__IR_TEST__.api.router.push(p), path)
}

/**
 * The one way to skip (testing.md 2.2): it says why, and the report counts the test as skipped, never as a pass. Call it
 * first in a test body.
 */
export function skipUnless(condition: boolean, reason: string): void {
  if (condition) return
  console.log(`SKIPPED: ${reason}`)
  test.skip(true, reason)
}

/** `getByTestId` under the name the design uses. */
export const testid = (page: Page, id: string) => page.getByTestId(id)

/** The host's control calls. */
export async function control(page: Page, name: 'data' | 'proxy', body: Record<string, string>): Promise<void> {
  const r = await page.request.post(`/__control__/${name}`, { data: body })
  expect(r.status()).toBe(200)
}

export interface HostRequest {
  method: string
  path: string
  status: number
  bytes: number
}
export async function hostRequests(page: Page): Promise<HostRequest[]> {
  return (await page.request.get('/__control__/requests')).json() as Promise<HostRequest[]>
}
export async function clearHostRequests(page: Page): Promise<void> {
  await page.request.delete('/__control__/requests')
}
