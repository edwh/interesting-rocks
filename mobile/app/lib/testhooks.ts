// The one test seam (architecture.md section 3, D-ARCH-13). `window.__IR_TEST__` is declared, read and honoured
// here and nowhere else. It is read once at start-up and ignored in a release build.
import type { RuntimeConfig } from '@rocks/core/config'
import type { Clock, Services } from '@rocks/core/ports'
import type { BackResult } from './layers'

/** Every timing constant that would make a test slow. Production values here; tests shorten them (3.1). */
export interface Delays {
  retryBaseMs: number[]
  syncEnqueueDebounceMs: number
  syncForegroundMinGapMs: number
  syncTickMs: number
  dataCheckMinGapMs: number
  signInPollMs: number
  signInGiveUpMs: number
  signInPollTimeoutMs: number
  mapMoveDebounceMs: number
  mapFilterDebounceMs: number
  mapBusyAfterMs: number
  searchDebounceMs: number
  viewSaveDebounceMs: number
  splashStillStartingMs: number
  deviceGraceMs: number
  /** A snackbar without an action (ux.md S-24 says 5 seconds; architecture.md's 4000 loses). */
  toastMs: number
  /** A snackbar with an action: Undo must last. */
  toastActionMs: number
  logFlushMs: number
  beaconQuietMs: number
  /** How long the cluster worker may take to answer ready before the main thread takes over (6.2 step 5). */
  workerReadyMs: number
  /** Stage B waits for the pins this long at most (6.1 step 8). */
  stageBWaitMs: number
  /** A stage B job that has not finished after this long is given up on and logged (6.2 step 8). */
  stageBJobMs: number
  /** The link the app was started with is given this long to open; then start-up goes on without it (6.1 step 7). */
  launchLinkMs: number
}

export const DEFAULT_DELAYS: Readonly<Delays> = {
  retryBaseMs: [2000, 5000, 15000, 60000, 300000, 900000],
  syncEnqueueDebounceMs: 2000,
  syncForegroundMinGapMs: 30000,
  syncTickMs: 300000,
  dataCheckMinGapMs: 21600000,
  signInPollMs: 3000,
  signInGiveUpMs: 900000,
  signInPollTimeoutMs: 15000,
  mapMoveDebounceMs: 60,
  mapFilterDebounceMs: 150,
  mapBusyAfterMs: 400,
  searchDebounceMs: 250,
  viewSaveDebounceMs: 1000,
  splashStillStartingMs: 8000,
  deviceGraceMs: 600000,
  toastMs: 5000,
  toastActionMs: 12000,
  logFlushMs: 2000,
  beaconQuietMs: 0,
  workerReadyMs: 3000,
  stageBWaitMs: 3000,
  stageBJobMs: 10000,
  launchLinkMs: 10000,
}

export type BootStage =
  | 'html'
  | 'config'
  | 'prefs'
  | 'data'
  | 'userdb'
  | 'map'
  | 'marks'
  | 'ready'
  | 'stage-b'
  | 'done'
  | 'fatal'

/** What the map task puts under api.map. Loose on purpose: the map owns its shapes. */
export interface IrTestMapApi {
  view(): { lat: number; lon: number; zoom: number }
  drawn(): unknown
  hit(x: number, y: number): unknown | null
  setView(lat: number, lon: number, zoom: number): Promise<void>
  idle(): Promise<void>
}

/** What the sync task puts under api.sync. */
export interface IrTestSyncApi {
  trigger(reason: string): Promise<void>
  state(): unknown
}

export interface IrTestApi {
  /** Resolves when start-up stage A is finished. */
  ready(): Promise<void>
  stage(): BootStage
  services: Services
  router: { push(path: string): Promise<void>; path(): string }
  layers: { stack(): string[]; closeAll(): void }
  /** Runs the same backAction as the Android button. */
  pressBack(): Promise<BackResult>
  sync?: IrTestSyncApi
  map?: IrTestMapApi
  /** As if the system opened the app with this link. */
  openLink(url: string): Promise<void>
  /** No sync job, map request or timer pending. */
  idle(): Promise<void>
}

export interface IrTest {
  /** Any adapter replaced by a fake (merged over the real services). */
  adapters?: Partial<Services>
  /** A fake clock for the whole app. */
  clock?: Clock
  /** Server, data, tile address and build overrides. */
  config?: Partial<RuntimeConfig>
  delays?: Partial<Delays>
  /** Browser build: keep the in-memory databases across reloads. */
  keepDb?: boolean
  /** Browser build: the link the app was started with, as the phone's system would hand one over (a cold start by a link). */
  launchUrl?: string
  noBeacon?: boolean
  /**
   * The server's features as if E03 said so, whatever it says (photos.md 6.2: features.photos; new-places.md 4.2:
   * features.places; comments.md 4.2: features.comments).
   */
  features?: { photos?: boolean; places?: boolean; comments?: boolean }
  /** Filled by the app once start-up has begun. */
  api?: IrTestApi
}

declare global {
  // eslint-disable-next-line no-var
  var __IR_TEST__: IrTest | undefined
}

let current: IrTest | undefined

/**
 * Reads the global once. In a release build it is ignored and removed, so nothing later can read it.
 * Called by the services plugin before anything else.
 */
export function initHooks(build: RuntimeConfig['build'], source: { __IR_TEST__?: IrTest } = globalThis): IrTest | undefined {
  const found = source.__IR_TEST__
  if (build === 'release') {
    if (found !== undefined) source.__IR_TEST__ = undefined
    current = undefined
    return undefined
  }
  current = found
  return current
}

/** The hooks, or undefined in production. */
export function hooks(): IrTest | undefined {
  return current
}

/** Production delays with the hook's values laid over them. A value the hook leaves out is the production one. */
export function delays(): Delays {
  return { ...DEFAULT_DELAYS, ...(current?.delays ?? {}) }
}

/** For tests of code that reads the hooks: forget what was read. */
export function resetHooks(): void {
  current = undefined
}

/** The app writes its own handles here after start-up, so tests can reach inside without touching Pinia. */
export function setApi(api: IrTestApi): void {
  if (current) current.api = api
}
