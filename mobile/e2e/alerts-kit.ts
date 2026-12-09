// Helpers of the Nearby alerts browser tests (alerts*.e2e.ts). No test code lives here: only ways to give the page a
// position and a clock that the test controls, to read what it announced, and to find a fixture place to walk past.
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { beaconsOf, testid } from './support/harness'
import { fixturePlaces } from './support/fixtures'
import type { FixturePlace } from './support/fixtures'

const M_PER_DEG = 111_320

const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number => {
  const dy = (a.lat - b.lat) * M_PER_DEG
  const dx = (a.lon - b.lon) * M_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180))
  return Math.hypot(dx, dy)
}

/**
 * A highlighted holy well (tier 1, an alert layer, open) with no other place within 800 m, so exactly one place is in
 * the alert. `photo` asks for one that has a photo (`with`) or none (`without`). `layer: 'any'` allows a place of any of
 * the default alert layers instead of a well.
 */
export function aloneWell(o: { photo?: 'with' | 'without'; layer?: 'wells' | 'any' } = {}): FixturePlace {
  const all = fixturePlaces()
  const defaults = ['goldsworthy', 'gormley', 'landart', 'artwork', 'prehistoric', 'wells', 'greenman', 'follies', 'trees', 'caves', 'rocks', 'writers', 'ghostsigns']
  const found = all.find(
    (p) =>
      (o.layer === 'any' ? defaults.includes(p.layer) : p.layer === 'wells') &&
      p.tier === 1 &&
      p.access !== 'gone' &&
      (o.photo === 'with' ? p.photos > 0 : o.photo === 'without' ? p.photos === 0 : true) &&
      all.every((q) => q.id === p.id || metres(p, q) > 800),
  )
  if (!found) throw new Error(`the fixture has no lone well (${o.photo ?? 'any photo'})`)
  return found
}

/** A position `north` metres north of a place (negative: south). */
export const northOf = (p: { lat: number; lon: number }, north: number) => ({ lat: p.lat + north / M_PER_DEG, lon: p.lon })

/**
 * Before the app loads: a clock the test moves (`advanceTime`), a spy on the vibration (`buzzes`) and, with `geo`, a
 * permission the test decides. The clock goes in through the test seam: the page's own seam object gets a `clock` the
 * moment startApp assigns it. Time starts at `startMs` (noon on a December day: outside quiet hours).
 */
export async function installAlertsPage(context: BrowserContext, o: { startMs?: number; geo?: 'prompt' | 'granted' | 'denied' } = {}): Promise<void> {
  await context.addInitScript(
    ({ startMs, geo }) => {
      const w = window as unknown as Record<string, unknown>
      let skew = startMs - Date.now()
      const clock = {
        now: () => Date.now() + skew,
        monotonic: () => performance.now() + skew,
        after: (ms: number, fn: () => void) => {
          const id = setTimeout(fn, ms)
          return () => clearTimeout(id)
        },
        every: (ms: number, fn: () => void) => {
          const id = setInterval(fn, ms)
          return () => clearInterval(id)
        },
        offsetMinutes: () => 0,
      }
      w.__alertsTime = { advance: (ms: number) => void (skew += ms), set: (epoch: number) => void (skew = epoch - Date.now()), now: () => clock.now() }
      // The order of this script and startApp's own is not defined: take over a seam object that is already there too.
      const existing = (window as unknown as { __IR_TEST__?: Record<string, unknown> }).__IR_TEST__
      let seam: unknown = existing ? { ...existing, clock } : undefined
      Object.defineProperty(window, '__IR_TEST__', {
        configurable: true,
        get: () => seam,
        set: (v: Record<string, unknown>) => {
          seam = { ...v, clock }
        },
      })
      // The vibration is recorded, never done.
      const buzzes: number[][] = []
      w.__buzzes = buzzes
      Object.defineProperty(Navigator.prototype, 'vibrate', { configurable: true, value: (p: number[] | number) => (buzzes.push(Array.isArray(p) ? p : [p]), true) })
      if (geo !== undefined) {
        // The person's answer to the browser's own location prompt, decided by the test.
        const state = { value: geo as string }
        w.__geoState = state
        const real = navigator.geolocation
        Object.defineProperty(Navigator.prototype, 'permissions', {
          configurable: true,
          get: () => ({ query: async () => ({ state: state.value, onchange: null }) }),
        })
        const asked: string[] = []
        w.__geoAsked = asked
        const deny = { code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }
        Object.defineProperty(navigator, 'geolocation', {
          configurable: true,
          value: {
            getCurrentPosition: (ok: PositionCallback, err?: PositionErrorCallback) => {
              asked.push('getCurrentPosition')
              if (state.value === 'denied') return err?.(deny as GeolocationPositionError)
              state.value = 'granted'
              real.getCurrentPosition(ok, err ?? undefined, { timeout: 5000 })
            },
            watchPosition: (ok: PositionCallback, err?: PositionErrorCallback, opts?: PositionOptions) => {
              if (state.value !== 'granted') {
                err?.(deny as GeolocationPositionError)
                return 0
              }
              return real.watchPosition(ok, err ?? undefined, opts)
            },
            clearWatch: (id: number) => real.clearWatch(id),
          },
        })
      }
    },
    { startMs: o.startMs ?? Date.UTC(2026, 11, 9, 12, 0, 0), geo: o.geo },
  )
}

export const advanceTime = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as { __alertsTime: { advance(n: number): void } }).__alertsTime.advance(n), ms)
export const setTime = (page: Page, epochMs: number) => page.evaluate((n) => (window as unknown as { __alertsTime: { set(n: number): void } }).__alertsTime.set(n), epochMs)
export const buzzes = (page: Page): Promise<number[][]> => page.evaluate(() => (window as unknown as { __buzzes: number[][] }).__buzzes)
export const geoState = (page: Page): Promise<string> => page.evaluate(() => (window as unknown as { __geoState: { value: string } }).__geoState.value)
export const geoAsked = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __geoAsked: string[] }).__geoAsked)

/** How many fixes the while-open mode has decided so far (it announces each, with a reason and never a position). */
export const decidedFixes = (page: Page): number => beaconsOf(page).filter((b) => b.name === 'alerts-fix').length

/** The reasons of the decided fixes, in order ('alert' for the one that gave an alert). */
export const reasons = (page: Page): string[] => beaconsOf(page).filter((b) => b.name === 'alerts-fix').map((b) => String(b.reason))

/**
 * One step of a walk: the browser is given the position (the injected fix of the test), the engine decides it, and a
 * minute goes by on the page's clock. Resolves when the engine has dealt with it.
 */
export async function step(page: Page, context: BrowserContext, at: { lat: number; lon: number }, o: { accuracy?: number; ms?: number } = {}): Promise<void> {
  const before = decidedFixes(page)
  await context.setGeolocation({ latitude: at.lat, longitude: at.lon, accuracy: o.accuracy ?? 10 })
  await expect.poll(() => decidedFixes(page), { message: 'the while-open mode deciding the fix' }).toBeGreaterThan(before)
  await advanceTime(page, o.ms ?? 60_000)
}

/** Opens Nearby alerts from the map menu. */
export async function openAlerts(page: Page): Promise<void> {
  await testid(page, 'map-menu').click()
  await testid(page, 'menu-alerts').click()
  await expect(testid(page, 'alerts')).toBeVisible()
}

/** Back to the map from a route page. */
export async function backToMap(page: Page): Promise<void> {
  await testid(page, 'route-back').click()
  await expect(testid(page, 'page-map')).toBeVisible()
}
