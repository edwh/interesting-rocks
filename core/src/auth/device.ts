// DeviceIdentity (architecture D-ARCH-10, api.md 17): the device token lives in the secure store, a marker that one was
// issued in Prefs. The secure-storage plugin answers "absent" both for a key never set and for an unreadable keystore, and
// the reference app lost a person's identity that way. So an empty store for a device that was issued a token is never
// taken as proof: re-read, wait ten minutes, and only then register a new device. A 401 is guarded the same way.

import type { DevicePlatform } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { Prefs, SecureStore } from '../ports/prefs'
import { ServerError } from '../server/error'
import type { ServerApi } from '../server/api'

export const DEVICE_KEYS = {
  /** SecureStore. */
  token: 'ir.device.token',
  /** Prefs: { at } set after the server issued a token. */
  issued: 'ir.device.issued.v1',
  /** Prefs: { since } the first failed read of an issued device's token. */
  grace: 'ir.device.grace.v1',
  /** Prefs: the device id the server gave (not secret). */
  id: 'ir.device.id',
} as const

export const DEVICE_GRACE_MS = 600000
/** Re-reads of an empty store, in ms after the first read (architecture D-ARCH-10: 0, 1, 2, 4 and 8 s). */
export const DEVICE_REREAD_AT_MS: readonly number[] = [1000, 2000, 4000, 8000]

export interface DeviceIdentityDeps {
  secure: SecureStore
  prefs: Prefs
  clock: Clock
  api: Pick<ServerApi, 'devices'>
  log: Pick<AppLog, 'info' | 'warn'>
  appVersion: string
  platform: DevicePlatform
  /** The phone model, never a person's name. */
  label?: string
  graceMs?: number
  rereadAtMs?: readonly number[]
}

export class DeviceIdentity {
  private readonly d: DeviceIdentityDeps
  private cached: string | null = null
  private ensuring: Promise<{ deviceId: string | null }> | null = null
  private reregistering: Promise<'registered' | 'wait'> | null = null
  private listeners: ((deviceId: string | null) => void)[] = []

  constructor(deps: DeviceIdentityDeps) {
    this.d = deps
  }

  /** The bearer token for ServerClient; null when there is none. Never registers. */
  async token(): Promise<string | null> {
    if (this.cached) return this.cached
    const t = await this.d.secure.get(DEVICE_KEYS.token)
    if (t) this.cached = t
    return t
  }

  async deviceId(): Promise<string | null> {
    return this.d.prefs.get<string | null>(DEVICE_KEYS.id, null)
  }

  /** Called with the new device id after a new device was registered, so the app can show the person as signed out. */
  onRegistered(cb: (deviceId: string | null) => void): () => void {
    this.listeners.push(cb)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== cb)
    }
  }

  /**
   * Makes sure this install has a device token. Throws ServerError: the registration's own failure, or a retry-after
   * error while the ten-minute guard is running. Other errors are local (the secure store could not be written).
   */
  ensure(): Promise<{ deviceId: string | null }> {
    if (!this.ensuring) {
      this.ensuring = this.doEnsure().finally(() => {
        this.ensuring = null
      })
    }
    return this.ensuring
  }

  /** The server answered 401: it forgot this device. Registers a new one at most once in ten minutes. */
  handleUnauthorised(): Promise<'registered' | 'wait'> {
    if (!this.reregistering) {
      this.reregistering = this.doReregister().finally(() => {
        this.reregistering = null
      })
    }
    return this.reregistering
  }

  // ---- internals ----

  private get graceMs(): number {
    return this.d.graceMs ?? DEVICE_GRACE_MS
  }

  private async doEnsure(): Promise<{ deviceId: string | null }> {
    if (await this.readToken()) {
      await this.d.prefs.remove(DEVICE_KEYS.grace)
      return { deviceId: await this.deviceId() }
    }
    const marker = await this.d.prefs.get<{ at: number } | null>(DEVICE_KEYS.issued, null)
    if (!marker) return this.register()

    // A token was issued once and the store now says there is none: it may be unreadable, not empty.
    this.d.log.warn('device', 'secure store empty for an issued device')
    let grace = await this.d.prefs.get<{ since: number } | null>(DEVICE_KEYS.grace, null)
    if (!grace) {
      const since = this.d.clock.now()
      let waited = 0
      for (const at of this.d.rereadAtMs ?? DEVICE_REREAD_AT_MS) {
        await this.sleep(at - waited)
        waited = at
        if (await this.readToken()) {
          await this.d.prefs.remove(DEVICE_KEYS.grace)
          return { deviceId: await this.deviceId() }
        }
      }
      grace = { since }
      await this.d.prefs.set(DEVICE_KEYS.grace, grace)
    }
    const remaining = grace.since + this.graceMs - this.d.clock.now()
    if (remaining > 0) {
      throw new ServerError({
        kind: 'unauthorised',
        action: 'wait_retry_after',
        retryable: true,
        retryAfterMs: remaining,
        detail: 'device token unreadable; not registering a new device yet',
      })
    }
    this.d.log.info('device', `registering a new device; previous device issued at ${marker.at}`)
    return this.register()
  }

  private async doReregister(): Promise<'registered' | 'wait'> {
    const marker = await this.d.prefs.get<{ at: number } | null>(DEVICE_KEYS.issued, null)
    if (marker && this.d.clock.now() - marker.at < this.graceMs) return 'wait'
    this.d.log.info('device', `server does not know this device; registering a new one${marker ? `; previous issued at ${marker.at}` : ''}`)
    await this.register()
    return 'registered'
  }

  private async readToken(): Promise<string | null> {
    this.cached = null
    return this.token()
  }

  private async register(): Promise<{ deviceId: string | null }> {
    const res = await this.d.api.devices.register({
      platform: this.d.platform,
      appVersion: this.d.appVersion,
      ...(this.d.label ? { label: this.d.label } : {}),
    })
    // Token first: a marker without a token would start the ten-minute wait for nothing.
    await this.d.secure.set(DEVICE_KEYS.token, res.token)
    this.cached = res.token
    await this.d.prefs.set(DEVICE_KEYS.id, res.deviceId)
    await this.d.prefs.set(DEVICE_KEYS.issued, { at: this.d.clock.now() })
    await this.d.prefs.remove(DEVICE_KEYS.grace)
    this.d.log.info('device', 'registered a device')
    for (const cb of [...this.listeners]) cb(res.deviceId)
    return { deviceId: res.deviceId }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.d.clock.after(Math.max(0, ms), resolve)
    })
  }
}
