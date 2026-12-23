// The oldest app the server works with (REQ-26, docs/app/app-versions.md). The server keeps a minimum and a recommended
// version per platform; this is the app's half: it asks the rule (E53) at start and when it comes back, at most every
// CHECK_EVERY_MS, and it notes any 426 upgrade_required the server gives. Below the minimum the app shows only the Update
// screen, and keeps showing it, even with no connection, until this version is replaced or the server lets it through
// again (the minimum was lowered). Below the recommended version it shows one line, which can be put away for that
// version. Nothing on the phone is dropped: the outboxes and the sync already stop and keep everything on a 426.

import type { AppVersionResponse } from '../api/types'
import type { ClientPlatform } from '../api/types'
import type { Clock } from '../ports/clock'
import type { Prefs } from '../ports/prefs'
import { compareAppVersion } from '../data/version'

/** What is kept on the phone. */
export const UPGRADE_PREF = 'ir.upgrade'
/** How often the app asks the rule when nothing else has told it (a start, coming back, coming online). */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

/** The App Store's number for the app (scripts/site/ios-store-url.txt). */
export const APP_STORE_ID = '6845099286'

interface Kept {
  /** The installed version the server refused; the screen shows while this is still the version. */
  blockedFor?: string
  /** The recommended version last heard, and the one the person put the line away for. */
  recommended?: string
  dismissed?: string
  /** When the rule was last read. */
  checkedAt?: number
}

export interface UpgradeState {
  /** Show the Update screen and nothing else. */
  blocked: boolean
  /** The newer version to mention in the line, or null for no line. */
  newer: string | null
}

export interface UpgradeDeps {
  prefs: Prefs
  clock: Clock
  /** The installed version (RuntimeConfig.version). */
  version: string
}

/**
 * The store's page for the app. https, which each phone hands to its store app (Android to Google Play, iOS to the App
 * Store); the app's link opener allows https only. The browser build has no store: the Play listing.
 */
export function storeUrl(platform: ClientPlatform, androidAppId: string): string {
  if (platform === 'ios') return `https://apps.apple.com/app/id${APP_STORE_ID}`
  // A debug build's id ends in ".dev" (RuntimeConfig.appId); the store knows only the release id.
  return `https://play.google.com/store/apps/details?id=${encodeURIComponent(androidAppId.replace(/\.dev$/, ''))}`
}

export class UpgradeGate {
  private readonly d: UpgradeDeps
  private kept: Kept = {}
  private loaded = false
  private asking: Promise<void> | null = null
  private readonly listeners = new Set<(s: UpgradeState) => void>()
  state: UpgradeState = { blocked: false, newer: null }

  constructor(deps: UpgradeDeps) {
    this.d = deps
  }

  /** Reads what is kept: a refusal of this version shows the screen at once, before any answer. */
  async load(): Promise<UpgradeState> {
    this.kept = await this.d.prefs.get<Kept>(UPGRADE_PREF, {})
    if (this.kept === null || typeof this.kept !== 'object') this.kept = {}
    this.loaded = true
    this.publish()
    return this.state
  }

  /**
   * Asks the rule, unless it was read less than CHECK_EVERY_MS ago (force: ask anyway). While this version is refused it
   * always asks: the Update screen is all the person can use, and a lowered minimum must take it down at the next start,
   * not hours later. A failure (no connection, no server address) changes nothing and is not remembered as a check, so
   * the next start or return asks again.
   */
  check(ask: () => Promise<AppVersionResponse>, o: { force?: boolean } = {}): Promise<void> {
    if (this.asking) return this.asking
    const last = this.kept.checkedAt
    const now = this.d.clock.now()
    if (!o.force && !this.state.blocked && last !== undefined && now >= last && now - last < CHECK_EVERY_MS) return Promise.resolve()
    this.asking = (async () => {
      try {
        const a = await ask()
        await this.apply(a)
      } catch {
        // a 426 from the rule itself cannot happen (the server never refuses it); anything else is tried again later
      } finally {
        this.asking = null
      }
    })()
    return this.asking
  }

  /** The server's answer to E53. */
  async apply(a: AppVersionResponse): Promise<void> {
    if (!this.loaded) await this.load()
    const next: Kept = { ...this.kept, checkedAt: this.d.clock.now() }
    if (a.upgrade === true) next.blockedFor = this.d.version
    else delete next.blockedFor
    if (typeof a.recommended === 'string' && a.recommended !== '') next.recommended = a.recommended
    else delete next.recommended
    await this.save(next)
  }

  /** Any request answered 426 upgrade_required: this version is refused. */
  async refused(): Promise<void> {
    if (!this.loaded) await this.load()
    if (this.kept.blockedFor === this.d.version) return
    await this.save({ ...this.kept, blockedFor: this.d.version })
  }

  /** The line put away, for the version it names. */
  async dismiss(): Promise<void> {
    if (this.state.newer === null) return
    await this.save({ ...this.kept, dismissed: this.state.newer })
  }

  subscribe(cb: (s: UpgradeState) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private async save(next: Kept): Promise<void> {
    this.kept = next
    this.publish()
    await this.d.prefs.set(UPGRADE_PREF, next)
  }

  private publish(): void {
    const k = this.kept
    const blocked = k.blockedFor === this.d.version
    const r = k.recommended
    const newer = !blocked && r !== undefined && compareAppVersion(this.d.version, r) < 0 && k.dismissed !== r ? r : null
    if (blocked === this.state.blocked && newer === this.state.newer) return
    this.state = { blocked, newer }
    for (const cb of this.listeners) cb(this.state)
  }
}
