// Helpers of the Nearby alerts browser tests (alerts*.e2e.ts). No test code lives here: only ways to give the page a
// position and a clock that the test controls, to read what it announced, and to find a fixture place to walk past.
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { beaconsOf, testid } from './support/harness'
import { closeReturnedMenu } from './support/map'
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
      // The order of this script and startApp's own (and the fake plugin's) is not defined: take over a seam object that is
      // already there, and pass what is assigned on to any accessor installed before this one.
      const prior = Object.getOwnPropertyDescriptor(window, '__IR_TEST__')
      const existing = prior?.get ? undefined : (prior?.value as Record<string, unknown> | undefined)
      let own: unknown = existing ? { ...existing, clock } : undefined
      Object.defineProperty(window, '__IR_TEST__', {
        configurable: true,
        get: () => (prior?.get ? prior.get.call(window) : own),
        set: (v: Record<string, unknown>) => {
          const decorated = { ...v, clock }
          if (prior?.set) prior.set.call(window, decorated)
          else own = decorated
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
        // What the person answers when the browser asks ('allow' unless a test says 'deny').
        const answer = { value: 'allow' }
        w.__geoAnswer = answer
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
              if (state.value === 'prompt' && answer.value === 'deny') state.value = 'denied'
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
/** The person will refuse the browser's location question when it is asked (it stays "prompt" until then). */
export const geoWillRefuse = (page: Page): Promise<void> => page.evaluate(() => void ((window as unknown as { __geoAnswer: { value: string } }).__geoAnswer.value = 'deny'))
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

/**
 * With the phone's plugin in the page, the first start offers nearby alerts after the Welcome sheet (decision I-27):
 * a test about something else answers it with Not now, as a person would, and the map is in front again.
 */
export async function offerNotNow(page: Page): Promise<void> {
  await expect(testid(page, 'layer-offer')).toBeVisible()
  await testid(page, 'offer-not-now').click()
  await expect(testid(page, 'layer-offer')).toHaveCount(0)
}

/** Back to the map from a route page. */
/** Back from Nearby alerts, reached by the Menu, to the map with the Menu closed again (BE-BACK-04's rule). */
export async function backToMap(page: Page): Promise<void> {
  await testid(page, 'route-back').click()
  await closeReturnedMenu(page)
}

// ---- a phone-like plugin in the page ----

export interface PluginSeed {
  perms?: { notifications: string; location: string; locationServices?: boolean | null; channels?: Record<string, string> | null }
  /** What requestPermissions answers for each permission. */
  answers?: { notifications: string; location: string }
  status?: Record<string, unknown>
  outbox?: Array<{ id: string; seq: number; action: 'visited'; placeId: string; atMs: number; alertId: string; snapshot: unknown }>
  taps?: Array<{ tapId: string; kind: string; placeIds: string[]; navigate: boolean; problem: string | null }>
}

/**
 * Puts a scriptable stand-in for the phone's plugin into the page (the app's `alerts` port through the test seam), with
 * its state kept in sessionStorage so a reload of the page meets the same plugin. Before the app loads. The test
 * reaches it as `window.__alertsFake`: `state()`, `emit(event, payload)`, `setStatus(patch)`, `addTap(tap, alive)`.
 */
export async function installFakePlugin(context: BrowserContext, seed: PluginSeed = {}): Promise<void> {
  await context.addInitScript((s: PluginSeed) => {
    const w = window as unknown as Record<string, unknown>
    const KEY = '__alertsFakeState'
    const initial = {
      caps: { platform: 'android', backgroundService: true, nativeNotifications: true, canBuzz: true, playServices: true, debug: false, pluginVersion: 1, engineVersion: 2, sdkInt: 35 },
      perms: s.perms ?? { notifications: 'prompt', location: 'prompt', locationServices: true, channels: { status: 'ok', buzz: 'ok', sound: 'ok', quiet: 'ok', attention: 'ok' } },
      answers: s.answers ?? { notifications: 'granted', location: 'precise' },
      status: { state: 'off', pausedReason: null, startedAtMs: null, lastFixAtMs: null, lastAlertAtMs: null, watching: null, warnings: [], lastExit: null, dataVersion: null, engineVersion: 2, quietForSpeed: false, ...(s.status ?? {}) },
      outbox: s.outbox ?? [],
      taps: s.taps ?? [],
      acked: { outbox: [] as string[], taps: [] as string[] },
      settings: null as unknown,
      disclosure: 0,
      /** What the last configure said about "Mark visited" (decision I-25); null before any. */
      canMark: null as boolean | null,
      files: null as unknown,
      marks: { visited: [] as string[], wanted: [] as string[], hidden: [] as string[] },
      calls: [] as string[],
      asked: [] as string[],
      opened: [] as unknown[],
      cleared: 0,
    }
    const saved = sessionStorage.getItem(KEY)
    const state = saved ? (JSON.parse(saved) as typeof initial) : initial
    const save = () => sessionStorage.setItem(KEY, JSON.stringify(state))
    const listeners: Record<string, Set<(e: unknown) => void>> = {}
    const emit = (ev: string, p: unknown) => void [...(listeners[ev] ?? [])].forEach((f) => f(p))
    const rec = (n: string) => {
      state.calls.push(n)
      save()
    }
    const err = (code: string) => Object.assign(new Error(code), { code })
    const asks = (v: string) => v === 'prompt' || v === 'prompt-with-rationale'
    const fake = {
      available: true,
      getCapabilities: async () => (rec('getCapabilities'), state.caps),
      checkPermissions: async () => (rec('checkPermissions'), state.perms),
      requestPermissions: async (o: { notifications?: boolean; location?: boolean }) => {
        rec('requestPermissions')
        // Which question the phone was asked, in order (decision I-28 asks notifications before location).
        if (o.notifications) state.asked.push('notifications')
        if (o.location) state.asked.push('location')
        if (o.notifications && asks(state.perms.notifications)) state.perms.notifications = state.answers.notifications
        if (o.location && asks(state.perms.location)) state.perms.location = state.answers.location
        save()
        return state.perms
      },
      openSettings: async (o: unknown) => (rec('openSettings'), state.opened.push(o), save()),
      configure: async (o: { settings: unknown; disclosureVersion: number; canMarkVisited?: boolean }) => (rec('configure'), (state.settings = o.settings), (state.disclosure = o.disclosureVersion), (state.canMark = o.canMarkVisited ?? null), save(), { stored: true }),
      setDataFiles: async (o: unknown) => (rec('setDataFiles'), (state.files = o), save(), { ok: true, records: 0, layers: 0 }),
      setMarks: async (o: { replace?: Record<string, string[]>; add?: Record<string, string[]>; remove?: Record<string, string[]> }) => {
        rec('setMarks')
        const m = state.marks as Record<string, string[]>
        if (o.replace) for (const k of ['visited', 'wanted', 'hidden']) m[k] = [...(o.replace[k] ?? [])]
        for (const k of ['visited', 'wanted', 'hidden']) {
          if (o.add?.[k]) m[k] = [...new Set([...(m[k] as string[]), ...(o.add[k] as string[])])]
          if (o.remove?.[k]) m[k] = (m[k] as string[]).filter((x) => !(o.remove?.[k] as string[]).includes(x))
        }
        save()
        return { visited: m.visited?.length, wanted: m.wanted?.length, hidden: m.hidden?.length }
      },
      start: async () => {
        rec('start')
        const p = state.perms
        if (state.disclosure < 1) throw err('DISCLOSURE_REQUIRED')
        if (p.notifications !== 'granted') throw err('NOTIFICATIONS_NOT_ALLOWED')
        if (p.location !== 'precise') throw err('LOCATION_NOT_ALLOWED')
        if (!state.files) throw err('DATA_NOT_READY')
        state.status = { ...state.status, state: 'running', pausedReason: null, startedAtMs: (w.__alertsTime as { now(): number }).now(), watching: { places: 12, withinM: 1609 }, warnings: ['battery_saver'] }
        save()
        emit('statusChanged', state.status)
        return state.status
      },
      stop: async () => {
        rec('stop')
        state.status = { ...state.status, state: 'off', pausedReason: null, startedAtMs: null, watching: null, warnings: [] }
        save()
        emit('statusChanged', state.status)
        return state.status
      },
      getStatus: async () => (rec('getStatus'), state.status),
      drainOutbox: async (o?: { limit?: number }) => (rec('drainOutbox'), { rows: state.outbox.slice(0, o?.limit ?? 100), remaining: 0 }),
      ackOutbox: async (o: { ids: string[] }) => {
        rec('ackOutbox')
        state.outbox = state.outbox.filter((r) => !o.ids.includes(r.id))
        state.acked.outbox.push(...o.ids)
        save()
        return { acked: o.ids.length }
      },
      takeTaps: async () => (rec('takeTaps'), { taps: state.taps }),
      ackTap: async (o: { tapId: string }) => {
        rec('ackTap')
        state.taps = state.taps.filter((t) => t.tapId !== o.tapId)
        state.acked.taps.push(o.tapId)
        save()
      },
      loadEngineState: async () => ({ fired: [], alertLog: [] }),
      applyStateOps: async () => undefined,
      clearHistory: async () => (rec('clearHistory'), void (state.cleared += 1), save()),
      getDiagnostics: async () => ({ entries: [] }),
      buzz: async () => undefined,
      addListener: async (ev: string, fn: (e: unknown) => void) => {
        ;(listeners[ev] ??= new Set()).add(fn)
        return { remove: async () => void listeners[ev]?.delete(fn) }
      },
      removeAllListeners: async () => void Object.keys(listeners).forEach((k) => listeners[k]?.clear()),
    }
    w.__alertsFake = {
      state: () => JSON.parse(JSON.stringify(state)),
      emit,
      setStatus: (patch: Record<string, unknown>) => {
        state.status = { ...state.status, ...patch }
        save()
        emit('statusChanged', state.status)
      },
      setPerms: (patch: Record<string, unknown>) => void Object.assign(state.perms, patch) ?? save(),
      addTap: (tap: Record<string, unknown>, alive: boolean) => {
        const t = { kind: 'place', placeIds: [], navigate: false, problem: null, ...tap } as (typeof state.taps)[number]
        state.taps.push(t)
        save()
        if (alive) emit('notificationTapped', t)
      },
    }
    // The page's own seam gets this as its alerts adapter (the clock is added by installAlertsPage).
    const prior = Object.getOwnPropertyDescriptor(window, '__IR_TEST__')
    const wrap = (v: Record<string, unknown>) => ({ ...v, adapters: { ...((v.adapters as object) ?? {}), alerts: fake } })
    const existing = prior?.get ? undefined : (prior?.value as Record<string, unknown> | undefined)
    let seam: Record<string, unknown> | undefined = existing ? wrap(existing) : undefined
    Object.defineProperty(window, '__IR_TEST__', {
      configurable: true,
      get: () => (prior?.get ? prior.get.call(window) : seam),
      set: (v: Record<string, unknown>) => {
        if (prior?.set) prior.set.call(window, wrap(v))
        else seam = wrap(v)
      },
    })
  }, seed)
}

export const fakeState = <T = Record<string, unknown>>(page: Page): Promise<T> => page.evaluate(() => (window as unknown as { __alertsFake: { state(): unknown } }).__alertsFake.state()) as Promise<T>
export const fakeDo = <A>(page: Page, fn: (fake: unknown, a: A) => void, arg: A): Promise<void> =>
  page.evaluate(({ src, a }) => (0, eval)(src)((window as unknown as { __alertsFake: unknown }).__alertsFake, a), { src: `(${fn.toString()})`, a: arg }) as Promise<void>
