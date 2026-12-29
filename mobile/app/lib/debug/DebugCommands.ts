// Commands for the emulator scripts and the browser tests (architecture.md 7.5). They arrive as
// `interestingrocks://debug/<command>?...` through the link opener, which parses them only when the build is not
// release; this module is also never loaded in a release build (the plugin imports it behind a build constant).
import { checkAddress } from '@rocks/core/config'
import type { AddressKey, AddressOverrides, RuntimeConfig } from '@rocks/core/config'
import { LAYER } from '@rocks/core/nav'
import { PLACE_ID } from '@rocks/core/places'
import type { AppLog, BeaconPort, LinksPort, Prefs } from '@rocks/core/ports'

/** Every key the app keeps in Prefs, so `reset` can put the app back to a first start. */
export const RESET_KEYS: readonly string[] = [
  'ir.settings.v1',
  'ir.bad.settings',
  'ir.filters.v1',
  'ir.layers.new',
  'ir.map.view.v1',
  'ir.use.v1',
  'ir.dev.overrides.v1',
  'ir.dev.on.v1',
  'ir.sync.state.v1',
  'ir.device.issued.v1',
  'ir.device.grace.v1',
  'ir.features.v1',
]

const OVERRIDES_KEY = 'ir.dev.overrides.v1'

export interface DebugDeps {
  prefs: Prefs
  links: LinksPort
  beacon: BeaconPort
  log: Pick<AppLog, 'info' | 'warn'>
  config: Pick<RuntimeConfig, 'build'>
  openLayer(kind: string, key?: string): void
  openLink(url: string): Promise<void>
  snapshot(): { stage: string; route: string; layerDepth: number }
  /** Marks the places database for a fresh install from the bundle on the next start. */
  resetPlaces?(): Promise<void>
  /** Clears the user database (no confirmation: this is the test harness). */
  resetUser?(): Promise<void>
  /** Marks a place visited (today), wanted, or neither, the way the card's buttons do. */
  markPlace?(id: string, as: 'visited' | 'wishlist' | 'none'): Promise<void>
  /** Starts watching the position, as the locate button does (the `fix` beacon follows each position). */
  locate?(): Promise<void>
  /** How many places are marked now, for the `marks` beacon. */
  marksCount?(): { visited: number; wishlist: number }
  /** Goes to a page of the app (the router's push). */
  navigate?(path: string): Promise<void>
  /** What the Start button does after the person has chosen Exploring and accepted the disclosure: the mode, the acceptance, then start. */
  exploreStart?(): Promise<void>
  /** What the Stop button does. */
  exploreStop?(): Promise<void>
  /** Changes nearby-alert settings as the settings screen does (saved, given to the plugin at once). */
  alertsSettings?(patch: Record<string, unknown>): Promise<void>
  /** The alerts mode and the set-up state now, for the `alerts-state` beacon. */
  alertsState?(): { mode: string; state: string }
  /**
   * What the sign-in screen's Send does with an address. With the server's store-reviewer address the phone is signed in
   * at once (server.md S-35), which is how the emulator scripts sign in against a test server.
   */
  signIn?(email: string): Promise<void>
}

/** Enough of an address to hand to the sign-in screen (the screen and the server check it properly). */
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/

/** A path inside the app: a leading slash, then letters, digits, dashes, underscores and slashes. */
const ROUTE_PATH = /^\/(?!\/)[A-Za-z0-9/_-]*$/

const LATER: readonly string[] = ['sync', 'report']
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Runs one command. Never rejects. */
export function createDebugCommands(d: DebugDeps): (command: string, params: Record<string, string>) => Promise<void> {
  const layerKinds = new Set<string>(Object.values(LAYER))

  async function run(command: string, p: Record<string, string>): Promise<void> {
    switch (command) {
      case 'open-layer':
        if (!layerKinds.has(p.kind ?? '')) {
          d.log.warn('debug', 'open-layer: not a layer', { kind: String(p.kind) })
          return
        }
        d.openLayer(p.kind as string, p.key)
        return
      case 'open-link':
        await d.openLink(p.url ?? '')
        return
      case 'beacon-state':
        d.beacon.emit('state', d.snapshot())
        return
      case 'directions': {
        const lat = Number(p.lat)
        const lon = Number(p.lon)
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          d.log.warn('debug', 'directions: latitude and longitude must be numbers')
          return
        }
        await d.links.directions({ lat, lon, name: p.name ?? '' })
        return
      }
      case 'mark': {
        const as = p.as
        if (!PLACE_ID.test(p.id ?? '') || (as !== 'visited' && as !== 'wishlist' && as !== 'none')) {
          d.log.warn('debug', 'mark: an id and as=visited, wishlist or none are required')
          return
        }
        await d.markPlace?.(p.id as string, as)
        if (d.marksCount) d.beacon.emit('marks', d.marksCount())
        return
      }
      case 'signin': {
        const email = p.email ?? ''
        if (!d.signIn) d.log.warn('debug', 'signin: this build has no accounts')
        else if (!EMAIL.test(email)) d.log.warn('debug', 'signin: not an address')
        else await d.signIn(email)
        return
      }
      case 'locate':
        if (d.locate) await d.locate()
        else d.log.warn('debug', 'locate: this build has no position')
        return
      case 'marks':
        if (d.marksCount) d.beacon.emit('marks', d.marksCount())
        return
      case 'route':
        if (!ROUTE_PATH.test(p.path ?? '')) {
          d.log.warn('debug', 'route: a path of the app is required')
          return
        }
        await d.navigate?.(p.path as string)
        return
      case 'explore-start':
      case 'explore-stop':
        if (!d.exploreStart || !d.exploreStop) {
          d.log.warn('debug', `${command}: this build has no alerts`)
          return
        }
        await (command === 'explore-start' ? d.exploreStart() : d.exploreStop())
        if (d.alertsState) d.beacon.emit('alerts-state', d.alertsState())
        return
      case 'alerts-settings': {
        let patch: unknown
        try {
          patch = JSON.parse(p.json ?? '')
        } catch {
          patch = null
        }
        if (typeof patch !== 'object' || patch === null || Array.isArray(patch) || !d.alertsSettings) {
          d.log.warn('debug', 'alerts-settings: a JSON object of settings is required')
          return
        }
        await d.alertsSettings(patch as Record<string, unknown>)
        return
      }
      case 'alerts-state':
        if (d.alertsState) d.beacon.emit('alerts-state', d.alertsState())
        return
      case 'reset':
        for (const k of RESET_KEYS) await d.prefs.remove(k)
        await d.resetPlaces?.()
        await d.resetUser?.()
        return
      case 'settings': {
        const next: AddressOverrides = {}
        const given: [AddressKey, string | undefined][] = [
          ['serverUrl', p.server],
          ['dataUrl', p.data],
        ]
        for (const [key, raw] of given) {
          if (raw === undefined) continue
          const r = checkAddress(key, raw, d.config.build)
          if (r.ok) next[key] = r.url
          else d.log.warn('debug', 'settings: address refused', { key, reason: r.reason })
        }
        if (Object.keys(next).length > 0) {
          const old = await d.prefs.get<AddressOverrides>(OVERRIDES_KEY, {})
          await d.prefs.set(OVERRIDES_KEY, { ...old, ...next })
        }
        return
      }
      default:
        if (LATER.includes(command)) d.log.info('debug', `${command}: not in this build`)
        else d.log.warn('debug', 'unknown debug command', { command: command.slice(0, 40) })
    }
  }

  return async (command, params) => {
    try {
      await run(command, params)
    } catch (e) {
      d.log.warn('debug', `${command} failed`, { error: errText(e) })
    }
  }
}
