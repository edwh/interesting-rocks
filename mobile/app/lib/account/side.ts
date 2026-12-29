// The account side of the app, built in stage B (architecture.md 6.1 step 8) so the first paint never waits for it: the
// server client over the native HTTP adapter, this install's device identity, the remembered sign-in and the machine that
// follows it, the report outbox and the sync engine with its jobs. Framework-free: the stores and the boot plugin hand it
// the services and the open user database, and everything it does is tested here with fakes.
//
// With no server address set nothing is sent: the engine still runs (so its status says "not configured") but every job
// that needs a server is skipped, sign-in is not started, and the screens say so plainly.
import type { AccountInfo, AccountDevice, ClientPlatform } from '@rocks/core/api'
import { DEVICE_KEYS, DeviceIdentity, SignInMachine } from '@rocks/core/auth'
import type { SignInDelays } from '@rocks/core/auth'
import { TransportError } from '@rocks/core/ports'
import type { HttpPort, HttpRequest, HttpResponse, PlacesStore, Services, UserStore } from '@rocks/core/ports'
import { ReportOutbox } from '@rocks/core/reports'
import { ServerClient, createServerApi } from '@rocks/core/server'
import type { ServerApi } from '@rocks/core/server'
import { PhotoOutbox } from '@rocks/core/photos'
import { PlaceOutbox } from '@rocks/core/proposals'
import { CommentOutbox, forgetAgreements } from '@rocks/core/comments'
import { CommentsJob, DEFAULT_SYNC_DELAYS, DeviceJob, OutboxJob, PhotosJob, PlacesJob, SyncEngine } from '@rocks/core/sync'
import type { SyncDelays } from '@rocks/core/sync'
import { DEVICE_ID_KEY } from '../adapters/storage/user'
import { ASIDE_MAX_AGE_MS, AccountMarksJob, OWNER_KEY, adoptAccountRows } from '../sync/marks'
import type { SyncRegistry } from '../sync/registry'
import { UserDbAccountStore } from './record'
import { claimDrafts, draftPhotoFiles, forgetAccountDrafts } from '../reports/drafts'
import { canvasRedraw } from '../adapters/capture/redraw'

export const EXPORT_FILE_NAME = 'interesting-rocks-data.json'
/** E03's features as last answered (photos, places, comments), for a start with no connection. */
export const FEATURES_KEY = 'ir.features.v1'

export interface AccountSideDeps {
  services: Pick<Services, 'clock' | 'prefs' | 'secure' | 'http' | 'network' | 'appLife' | 'log' | 'config' | 'files' | 'upload' | 'photoFiles'>
  /** The open user database. */
  user: UserStore
  registry: SyncRegistry
  platform: ClientPlatform
  /** The phone model for the device list, when known. */
  label?: string
  rand?: () => number
  delays?: Partial<SignInDelays & SyncDelays & { deviceGraceMs: number }>
  /** Rows of visited or wishlist changed under the marks store (pulled, set aside, brought back or cleared): read them again. */
  onMarksChanged: () => void | Promise<void>
  /** Any answer from the server came back, or a request could not reach it (the connectivity store's two notes). */
  onServerOk?: () => void
  onServerFailure?: (kind: 'unreachable' | 'timeout') => void
  /** The server answered 426 upgrade_required: this version of the app is too old for it (REQ-26, the upgrade store). */
  onUpgradeRequired?: () => void
  /** The test seam's features.photos: when set, photos are on (or off) whatever the server says. Never set in a release. */
  forcePhotos?: boolean
  /** The test seam's features.places: when set, adding places is on (or off) whatever the server says. Never set in a release. */
  forcePlaces?: boolean
  /** The test seam's features.comments: when set, comments are on (or off) whatever the server says. Never set in a release. */
  forceComments?: boolean
  /** The active places database, or null while none is open: which proposals the public data holds (new-places.md 3.4). */
  places?: () => Pick<PlacesStore, 'numbersForIds' | 'byId' | 'info'> | null
}

export interface DeviceView {
  id: string
  /** The phone model the device registered with, or null (shown as "Unnamed device"). */
  label: string | null
  current: boolean
  createdDay: string
  lastSeenDay: string
}

/** How long Sign out waits for queued removals to go before it asks its question (decision I-79). */
export const REMOVALS_WAIT_MS = 5000

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class AccountSide {
  readonly client: ServerClient
  readonly api: ServerApi
  readonly device: DeviceIdentity
  readonly signIn: SignInMachine
  readonly outbox: ReportOutbox
  readonly engine: SyncEngine
  private readonly marksJob: AccountMarksJob
  readonly record: UserDbAccountStore
  readonly photos: PhotoOutbox
  /** E03's features.photos as last read; false until the server says otherwise. */
  private photosOn = false
  private photoListeners: ((on: boolean) => void)[] = []
  readonly places: PlaceOutbox
  /** E03's features.places as last read; false until the server says otherwise. */
  private placesOn = false
  private placeListeners: ((on: boolean) => void)[] = []
  readonly comments: CommentOutbox
  /** E03's features.comments as last read; false until the server says otherwise. */
  private commentsOn = false
  private commentListeners: ((on: boolean) => void)[] = []
  /** E03 has answered since this start: what it said wins over what was remembered. */
  private featuresHeard = false
  private skewMs = 0
  private started = false
  private readonly d: AccountSideDeps

  constructor(deps: AccountSideDeps) {
    this.d = deps
    const { services } = deps
    const { clock, log, config } = services

    // Every answer or failure is a hint about whether the server is reachable (D-ARCH-09, architecture.md 8.1 "online").
    const http: HttpPort = {
      request: async (r: HttpRequest): Promise<HttpResponse> => {
        try {
          const res = await services.http.request(r)
          deps.onServerOk?.()
          if (isUpgradeRequired(res)) deps.onUpgradeRequired?.()
          this.engine?.noteReachable()
          return res
        } catch (e) {
          if (e instanceof TransportError) deps.onServerFailure?.(e.kind)
          throw e
        }
      },
    }
    this.client = new ServerClient({
      http,
      clock,
      baseUrl: () => (config.serverUrl.trim() === '' ? null : config.serverUrl),
      token: () => this.device.token(),
      appVersion: config.version,
      platform: deps.platform,
    })
    this.api = createServerApi(this.client)
    // E03 says which features the server has on (photos.md 6.2): every answer to me() sets them, so the photo job neither sends
    // nor asks anything until the server has said photos are on (and stops again when it says they are off).
    const readMe = this.api.me
    this.api.me = async () => {
      const me = await readMe()
      this.featuresHeard = true
      const f = { photos: me.features?.photos === true, places: me.features?.places === true, comments: me.features?.comments === true }
      this.setPhotos(f.photos)
      this.setPlaces(f.places)
      this.setComments(f.comments)
      // Remembered for a start with no connection (EM-COMMENT-02: after an offline restart the card's Comments section,
      // with the person's own comment waiting to send, was not drawn, because nothing had told the app comments were on).
      void services.prefs.set(FEATURES_KEY, f).catch(() => undefined)
      return me
    }
    this.device = new DeviceIdentity({
      secure: services.secure,
      prefs: services.prefs,
      clock,
      api: this.api,
      log,
      appVersion: config.version,
      platform: deps.platform,
      ...(deps.label ? { label: deps.label } : {}),
      ...(deps.delays?.deviceGraceMs !== undefined ? { graceMs: deps.delays.deviceGraceMs } : {}),
    })
    this.record = new UserDbAccountStore(() => deps.user)
    this.signIn = new SignInMachine({
      api: this.api,
      clock,
      store: this.record,
      log,
      delays: { signInPollMs: deps.delays?.signInPollMs ?? 3000, signInGiveUpMs: deps.delays?.signInGiveUpMs ?? 900000 },
      ensureDevice: () => this.device.ensure(),
    })
    // Reports are written under, and sent only under, the account signed in now (decision I-36).
    this.outbox = new ReportOutbox({ store: deps.user, clock, api: this.api, log, clockCorrectionMs: () => this.skewMs, account: () => this.account()?.syncId ?? null })

    const marks = (this.marksJob = new AccountMarksJob({
      store: deps.user,
      api: this.api,
      clock,
      log,
      account: () => this.account(),
      onRowsChanged: () => deps.onMarksChanged(),
      onSkew: (ms) => (this.skewMs = ms),
    }))
    // The person's photos (photos.md section 3): written under, and sent only under, the account signed in now, after the
    // report they belong to has gone; nothing at all while the server's feature flag is off.
    this.photos = new PhotoOutbox({
      store: deps.user,
      files: services.photoFiles,
      upload: services.upload,
      api: this.api,
      clock,
      log,
      account: () => this.account()?.syncId ?? null,
      baseUrl: () => (config.serverUrl.trim() === '' ? null : config.serverUrl),
      token: () => this.device.token(),
      enabled: () => this.photosEnabled(),
      onDisabled: () => this.setPhotos(false),
      confirmEnabled: () => this.confirmFeature(() => this.photosEnabled()),
      trigger: () => this.engine?.trigger('enqueue'),
      clockCorrectionMs: () => this.skewMs,
      // once the server has decided, the full copy is replaced by a 480 px one drawn by the WebView (photos.md 2, step 10)
      redraw: canvasRedraw,
    })
    // The places the person proposes (new-places.md section 3): written under, and sent and shown only under, the account
    // signed in now; nothing at all while the server's feature flag is off. A visited mark asked for on the form is written
    // when the place arrives in the data, and the marks are read again.
    this.places = new PlaceOutbox({
      store: deps.user,
      api: this.api,
      clock,
      log,
      account: () => this.account()?.syncId ?? null,
      enabled: () => this.placesEnabled(),
      onDisabled: () => this.setPlaces(false),
      confirmEnabled: () => this.confirmFeature(() => this.placesEnabled()),
      trigger: () => this.engine?.trigger('enqueue'),
      clockCorrectionMs: () => this.skewMs,
      onMarksWritten: () => deps.onMarksChanged(),
      // after each read of E40, so one learnt of from the server that the data already holds is never a square (3.4)
      places: () => deps.places?.() ?? null,
    })
    // The comments the person writes (comments.md section 3): written under, and sent and shown only under, the account signed
    // in now; nothing at all while the server's feature flag is off. Other people's comments are never kept here (3.3).
    this.comments = new CommentOutbox({
      store: deps.user,
      api: this.api,
      clock,
      log,
      account: () => this.account()?.syncId ?? null,
      enabled: () => this.commentsEnabled(),
      onDisabled: () => this.setComments(false),
      confirmEnabled: () => this.confirmFeature(() => this.commentsEnabled()),
      trigger: () => this.engine?.trigger('enqueue'),
      clockCorrectionMs: () => this.skewMs,
    })
    deps.registry.prepend([
      new DeviceJob(this.device),
      new OutboxJob(this.outbox),
      new PhotosJob(this.photos),
      new PlacesJob(this.places),
      new CommentsJob(this.comments),
      marks,
    ])
    this.engine = new SyncEngine({
      clock,
      network: services.network,
      appLife: services.appLife,
      jobs: deps.registry.jobs,
      log,
      rand: deps.rand ?? Math.random,
      delays: { ...DEFAULT_SYNC_DELAYS, ...pick(deps.delays, ['retryBaseMs', 'syncEnqueueDebounceMs', 'syncForegroundMinGapMs', 'syncTickMs']) },
      configured: () => this.configured(),
      signedIn: () => this.account() !== null,
      onUnauthorised: () => this.device.handleUnauthorised(),
      // Returning to the front re-reads the sign-in state, whether or not the engine then decides to run (architecture.md 5.4).
      onForeground: () => {
        if (this.configured()) void this.signIn.onForeground().catch((e: unknown) => log.warn('account', 'foreground read failed', { error: errText(e) }))
      },
    })
    deps.registry.attach(this.engine)
  }

  /**
   * Photos are on (E03's features.photos, photos.md 6.2): the Photos row, own photos and the credit name are shown, and the
   * photo job runs, only while this is true. A test build may force it (the test seam's features.photos).
   */
  /**
   * Reads E03 again (which sets the feature flags) and then says whether the feature asked about is on: a removal answered
   * 404 counts as done only when it is (decision I-79). A failure to reach the server is thrown to the caller.
   */
  private async confirmFeature(on: () => boolean): Promise<boolean> {
    await this.api.me()
    return on()
  }

  /**
   * Before a sign-out reaches the server (decision I-79): waits for any run under way, then sends the account's queued
   * removals of visits, photos, comments and places, and says how many are still waiting. Nothing is dropped: what is left
   * stays queued for this account and goes when it signs in here again. Never throws.
   */
  async sendRemovals(): Promise<number> {
    const owner = this.account()?.syncId
    if (owner === undefined) return 0
    const log = this.d.services.log
    // The person has pressed Sign out and is waiting for the question: with a poor signal it comes after REMOVALS_WAIT_MS,
    // and what has not been sent by then is counted as waiting.
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.trySendRemovals(), new Promise<void>((resolve) => (timer = setTimeout(resolve, REMOVALS_WAIT_MS)))])
    clearTimeout(timer)
    let left = 0
    try {
      left += (await this.d.user.dirtyVisited(200)).filter((r) => r.removed === 1).length
    } catch (e) {
      log.warn('account', 'queued visit removals could not be counted', { error: errText(e) })
    }
    const waiting = { account: owner, states: ['removing'], limit: 500 }
    for (const list of [() => this.d.user.listMyPhotos(waiting), () => this.d.user.listMyComments(waiting), () => this.d.user.listMyPlaces(waiting)]) {
      try {
        left += (await list()).length
      } catch (e) {
        log.warn('account', 'queued removals could not be counted', { error: errText(e) })
      }
    }
    return left
  }

  private async trySendRemovals(): Promise<void> {
    const jobs = [
      async () => {
        await this.engine.idle()
        await this.marksJob.run({ reason: 'manual', online: true })
      },
      () => this.photos.sendRemovals(),
      () => this.comments.sendRemovals(),
      () => this.places.sendRemovals(),
    ]
    for (const job of jobs) {
      try {
        await job()
      } catch (e) {
        this.d.services.log.info('account', 'queued removals could not be sent before signing out', { error: errText(e) })
      }
    }
  }

  /** Milliseconds to add to the phone clock when stamping a change: the skew the marks job last measured (D-API-26). */
  clockCorrectionMs(): number {
    return this.skewMs
  }

  photosEnabled(): boolean {
    return this.d.forcePhotos ?? this.photosOn
  }

  /** Called with the new value whenever photosEnabled() changes. Returns the function that stops it. */
  onPhotosChange(cb: (on: boolean) => void): () => void {
    this.photoListeners.push(cb)
    return () => {
      this.photoListeners = this.photoListeners.filter((x) => x !== cb)
    }
  }

  private setPhotos(on: boolean): void {
    const before = this.photosEnabled()
    this.photosOn = on
    const after = this.photosEnabled()
    if (after !== before) for (const cb of this.photoListeners) cb(after)
  }

  /**
   * Adding places is on (E03's features.places, new-places.md 4.2): the ways in to Add a place show, and the places job runs,
   * only while this is true; places already made stay either way. A test build may force it (the test seam's features.places).
   */
  placesEnabled(): boolean {
    return this.d.forcePlaces ?? this.placesOn
  }

  /** Called with the new value whenever placesEnabled() changes. Returns the function that stops it. */
  onPlacesChange(cb: (on: boolean) => void): () => void {
    this.placeListeners.push(cb)
    return () => {
      this.placeListeners = this.placeListeners.filter((x) => x !== cb)
    }
  }

  private setPlaces(on: boolean): void {
    const before = this.placesEnabled()
    this.placesOn = on
    const after = this.placesEnabled()
    if (after !== before) for (const cb of this.placeListeners) cb(after)
  }

  /**
   * Comments are on (E03's features.comments, comments.md 4.2): the card's Comments section, Add a comment and My reports'
   * tabs show, and the comments job runs, only while this is true; comments already on the phone stay either way. A test
   * build may force it (the test seam's features.comments).
   */
  commentsEnabled(): boolean {
    return this.d.forceComments ?? this.commentsOn
  }

  /** Called with the new value whenever commentsEnabled() changes. Returns the function that stops it. */
  onCommentsChange(cb: (on: boolean) => void): () => void {
    this.commentListeners.push(cb)
    return () => {
      this.commentListeners = this.commentListeners.filter((x) => x !== cb)
    }
  }

  private setComments(on: boolean): void {
    const before = this.commentsEnabled()
    this.commentsOn = on
    const after = this.commentsEnabled()
    if (after !== before) for (const cb of this.commentListeners) cb(after)
  }

  /**
   * Which of the person's proposals the active places hold (new-places.md 3.4), and "mark it visited" for those that arrived.
   * At start, after a sign-in, and from the data service after each swap of the places (start.ts). Never throws.
   */
  async syncPlacesOnMap(places?: Pick<PlacesStore, 'numbersForIds' | 'byId' | 'info'> | null): Promise<void> {
    const p = places ?? this.d.places?.() ?? null
    if (p === null) return
    try {
      await this.places.syncOnMap(p)
    } catch (e) {
      this.d.services.log.warn('account', 'the added places could not be matched with the places', { error: errText(e) })
    }
  }

  /** A server address is set in this copy of the app. */
  configured(): boolean {
    return this.d.services.config.serverUrl.trim() !== ''
  }

  /** The signed-in account as the machine last knew it, or null. */
  account(): AccountInfo | null {
    const s = this.signIn.state()
    return s.kind === 'done' ? s.account : null
  }

  /**
   * Stage B: remember the device id for the marks' writer, show the remembered sign-in at once and ask the server about it,
   * then start the engine, which registers the device and sends what is waiting. Never throws.
   */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    const { log } = this.d.services
    // What the server last said of its features, until it answers again (a start with no connection asks nothing).
    const remembered = await this.d.services.prefs.get<{ photos?: boolean; places?: boolean; comments?: boolean } | null>(FEATURES_KEY, null).catch(() => null)
    if (remembered !== null && !this.featuresHeard) {
      this.setPhotos(remembered.photos === true)
      this.setPlaces(remembered.places === true)
      this.setComments(remembered.comments === true)
    }
    this.signIn.onAccountChange((prev, next) => void this.accountChanged(prev, next))
    this.signIn.subscribe((s) => {
      // The server forgot this device: register a new one (at most once in ten minutes) so the next try can work.
      if (s.kind === 'error' && s.code === 'invalid_token') void this.device.handleUnauthorised().catch((e: unknown) => log.warn('account', 'new device failed', { error: errText(e) }))
    })
    if (!this.configured()) {
      log.info('account', 'no server address: accounts and sync stay quiet')
      this.engine.start()
      return
    }
    // A start with no connection asks the server nothing (BE-OFFLINE-06): the engine registers the device when the network
    // comes back (its device job, then onRegistered below reads the sign-in state), and a device already registered reads
    // the sign-in state then.
    const network = this.d.services.network
    const online = await network.status().then((s) => s.online, () => true)
    if (!online) {
      const cancel = network.onChange((s) => {
        if (!s.online) return
        cancel()
        void this.device.token().then((tok) => (tok === null ? undefined : this.signIn.onForeground())).catch(() => undefined)
      })
    }
    // The very first start of an install registers the device before anything is read (there is nothing to read without a token).
    try {
      if (online && (await this.device.token()) === null) await this.device.ensure()
    } catch (e) {
      log.warn('account', 'this device could not be registered yet', { error: errText(e) })
    }
    this.device.onRegistered((id) => {
      void this.rememberDevice(id)
      // A device registered later is anonymous: read the sign-in state again (core/src/auth/signin.ts onForeground).
      void this.signIn.onForeground().catch(() => undefined)
    })
    try {
      await this.rememberDevice(await this.device.deviceId())
      this.skewMs = Number((await this.d.user.getSync('marks.skewMs')) ?? 0) || 0
    } catch (e) {
      log.warn('account', 'device id could not be kept for the marks', { error: errText(e) })
    }
    // Housekeeping while signed out too: what was kept for an account that has not been back for 90 days goes (I-36).
    try {
      // Visit logs kept for later by 0.6.0 and before have no account: they are the account the phone's rows belong to
      // (review 4, A3, as migration 3 gave reports); with none known, the next account that signs in has them (accountChanged).
      const owner = await this.d.user.getSync(OWNER_KEY)
      if (owner !== null && owner !== '') await claimDrafts(this.d.user, owner)
      await this.d.user.pruneAside(this.d.services.clock.now(), ASIDE_MAX_AGE_MS)
      // the photos' rows went with their account: their files go too; those of a visit log kept for later stay
      await this.photos.sweepFiles(await draftPhotoFiles(this.d.user))
    } catch (e) {
      log.warn('account', 'rows kept for other accounts could not be tidied', { error: errText(e) })
    }
    // which added places the public data holds, before anything draws them (new-places.md 3.4)
    await this.syncPlacesOnMap()
    this.engine.start()
    try {
      await this.signIn.start({ ask: online })
    } catch (e) {
      log.warn('account', 'sign-in state could not be read', { error: errText(e) })
    }
    // the remembered account is known now: a place that arrived while it was away is marked visited
    if (this.account() !== null) await this.syncPlacesOnMap()
  }

  stop(): void {
    this.engine.stop()
    this.d.registry.attach(null)
    this.started = false
  }

  private async rememberDevice(id: string | null): Promise<void> {
    if (id !== null) await this.d.user.setSync(DEVICE_ID_KEY, id)
  }

  /** A sign-in (or sign-out) finished: make the marks the signed-in account's and send what is waiting. */
  private async accountChanged(prev: AccountInfo | null, next: AccountInfo | null): Promise<void> {
    const { log } = this.d.services
    void prev
    if (next === null) return
    try {
      // visit logs kept for later of no account (0.6.0 and before, none known at start) join this account (review 4, A3)
      await claimDrafts(this.d.user, next.syncId)
      await adoptAccountRows(this.d.user, next.syncId, this.d.services.clock.now())
      // Read again even when no row moved: the phone's marks are now this account's, so the visits marked on notifications
      // that waited for it can be written (the alerts store applies the outbox when the marks are read again, I-36).
      await this.d.onMarksChanged()
    } catch (e) {
      log.warn('account', 'the marks could not be made this account\'s', { error: errText(e) })
    }
    // this account's places: read from the server now (whoever was read last), and marked visited if they arrived meanwhile
    this.places.askForNews({ fresh: true })
    // and its comments, written on its other phones and decided since (comments.md 3.2: "after sign-in")
    this.comments.askForNews({ fresh: true })
    await this.syncPlacesOnMap()
    this.engine.trigger('manual')
  }

  // ---- account screen ----

  /** The devices signed in to this account, this phone first. */
  async devices(): Promise<DeviceView[]> {
    const res = await this.api.account.devices()
    const list = res.devices.map(
      (x: AccountDevice): DeviceView => ({ id: x.id, label: x.label === undefined || x.label === '' ? null : x.label, current: x.current === true, createdDay: x.createdDay, lastSeenDay: x.lastSeenDay }),
    )
    return list.sort((a, b) => Number(b.current) - Number(a.current))
  }

  /** Signs another device out. This phone goes through the machine, so the screens and the remembered state follow. */
  async signOutDevice(id: string, o: { current: boolean }): Promise<void> {
    if (o.current) {
      await this.signIn.signOut()
      return
    }
    await this.api.account.signOutDevice(id)
  }

  /** Fetches the account's data file and hands it to the share sheet; nothing is written to shared storage. */
  async downloadData(): Promise<'shared' | 'saved' | 'cancelled'> {
    const body = await this.client.request({ method: 'GET', path: '/v1/me/export', timeoutMs: 60000 })
    return this.d.services.files.exportFile({ fileName: EXPORT_FILE_NAME, mime: 'application/json', text: JSON.stringify(body, null, 2) })
  }

  requestDeletion(): Promise<{ sent: boolean; expiresAt: string }> {
    return this.api.account.requestDeletion()
  }

  /**
   * Deletes the account with the emailed code (E21). The server has then ended this device's token, so this phone signs out at
   * once, forgets the account, clears the marks only if asked (otherwise they stay and go to whichever account comes next),
   * and registers a new device so signing in again can work. The places database is never touched.
   */
  async deleteAccount(code: string, o: { clearMarks: boolean }): Promise<void> {
    const gone = this.account()?.syncId ?? null
    await this.api.account.deleteAccount(code)
    const { log } = this.d.services
    // Every photo went with the account on the server (I-43): its rows and files go from this phone too.
    if (gone !== null) {
      try {
        await this.photos.forgetAccount(gone)
      } catch (e) {
        log.warn('account', 'the photos of the deleted account could not be deleted here', { error: errText(e) })
      }
      // its places were deleted or released on the server (I-45): its rows go from this phone too
      try {
        await this.places.forgetAccount(gone)
      } catch (e) {
        log.warn('account', 'the places of the deleted account could not be deleted here', { error: errText(e) })
      }
      // every comment went with the account on the server, accepted ones too (I-51): its rows go from this phone too
      try {
        await this.comments.forgetAccount(gone)
      } catch (e) {
        log.warn('account', 'the comments of the deleted account could not be deleted here', { error: errText(e) })
      }
      // its agreements to the rules for photos, comments and places, and the name in them, are its own (review 4, A2)
      try {
        await forgetAgreements(this.d.services.prefs, gone)
      } catch (e) {
        log.warn('account', 'the agreements of the deleted account could not be deleted here', { error: errText(e) })
      }
      // its visit logs kept for later, with their photos and the photos' positions, go too (review 4, A3)
      try {
        for (const file of await forgetAccountDrafts(this.d.user, gone)) await this.d.services.photoFiles.remove(file)
      } catch (e) {
        log.warn('account', 'the kept visit logs of the deleted account could not be deleted here', { error: errText(e) })
      }
    }
    try {
      await this.signIn.signOut()
    } catch (e) {
      log.warn('account', 'sign-out after deleting failed', { error: errText(e) })
    }
    await this.record.save({ account: null, pendingSignOut: false, lastSyncId: null })
    await this.d.user.detachMarks({ clear: o.clearMarks })
    await this.d.onMarksChanged()
    // The server ended this device's token with the account: forget it and register another at once.
    await this.d.services.secure.remove(DEVICE_KEYS.token)
    await this.d.services.prefs.remove(DEVICE_KEYS.issued)
    try {
      await this.device.ensure()
    } catch (e) {
      log.warn('account', 'a new device could not be registered after deleting', { error: errText(e) })
    }
  }
}

function pick<T extends object, K extends keyof T>(o: T | undefined, keys: readonly K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {}
  if (o === undefined) return out
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k]
  return out
}

/** A 426 in the server's own error shape (a proxy's 426, if there ever were one, is not the server's word). */
export function isUpgradeRequired(res: HttpResponse): boolean {
  if (res.status !== 426) return false
  try {
    const j = JSON.parse(res.text) as { error?: unknown }
    return j !== null && typeof j === 'object' && j.error === 'upgrade_required'
  } catch {
    return false
  }
}
