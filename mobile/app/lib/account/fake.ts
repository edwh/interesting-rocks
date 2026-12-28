// A scriptable AccountAccess for component and store tests (testing.md 2.1: every port has a fake with a failure
// switch). Nothing here talks to anything: `signIn` says what requireSignIn will do, the refs are the state a screen
// reads, and `api` is a ServerApi whose every method fails loudly until the test gives it an answer.
import { computed, ref, shallowRef } from 'vue'
import type { Ref } from 'vue'
import { ServerError } from '@rocks/core/server'
import type { ServerApi } from '@rocks/core/server'
import type { CommentOutbox } from '@rocks/core/comments'
import type { PhotoOutbox } from '@rocks/core/photos'
import type { PlaceOutbox } from '@rocks/core/proposals'
import type { ReportOutbox } from '@rocks/core/reports'
import type { SyncJob, SyncReason, SyncStatus } from '@rocks/core/sync'
import { ACCOUNT_ACCESS_KEY, canWriteOwn } from './access'
import type { AccountAccess, SignInReason } from './access'

/** A ServerApi whose methods all throw "not scripted" until replaced. `over` replaces any of them (one level deep). */
export function fakeServerApi(over: DeepPartial<ServerApi> = {}): ServerApi {
  const nope =
    (name: string) =>
    async (): Promise<never> => {
      throw new Error(`fakeServerApi: ${name} was not scripted`)
    }
  const base: ServerApi = {
    health: nope('health'),
    appVersion: nope('appVersion'),
    devices: { register: nope('devices.register') },
    me: nope('me'),
    signIn: { start: nope('signIn.start'), poll: nope('signIn.poll'), approve: nope('signIn.approve'), signOut: nope('signIn.signOut') },
    account: {
      devices: nope('account.devices'),
      signOutDevice: nope('account.signOutDevice'),
      requestDeletion: nope('account.requestDeletion'),
      deleteAccount: nope('account.deleteAccount'),
    },
    sync: nope('sync'),
    reports: { create: nope('reports.create'), list: nope('reports.list'), get: nope('reports.get'), withdraw: nope('reports.withdraw') },
    status: nope('status'),
    statusChanges: nope('statusChanges'),
    suggestions: { create: nope('suggestions.create'), list: nope('suggestions.list') },
    visits: { share: nope('visits.share') },
    photos: { mine: nope('photos.mine'), remove: nope('photos.remove'), place: nope('photos.place'), flag: nope('photos.flag') },
    places: { create: nope('places.create'), mine: nope('places.mine'), remove: nope('places.remove') },
    comments: { create: nope('comments.create'), place: nope('comments.place'), mine: nope('comments.mine'), remove: nope('comments.remove'), flag: nope('comments.flag') },
  }
  return {
    ...base,
    ...(over as Partial<ServerApi>),
    devices: { ...base.devices, ...over.devices },
    signIn: { ...base.signIn, ...over.signIn },
    account: { ...base.account, ...over.account },
    reports: { ...base.reports, ...over.reports },
    suggestions: { ...base.suggestions, ...over.suggestions },
    visits: { ...base.visits, ...over.visits },
    photos: { ...base.photos, ...over.photos },
    places: { ...base.places, ...over.places },
    comments: { ...base.comments, ...over.comments },
  }
}
type DeepPartial<T> = { [K in keyof T]?: T[K] extends (...a: never[]) => unknown ? T[K] : Partial<T[K]> }

const idleStatus = (): SyncStatus => ({ running: false, retryAt: null, needsSignIn: false, needsUpgrade: false, lastRunAt: null, jobs: {} })

export interface FakeAccountAccess extends AccountAccess {
  configured: Ref<boolean>
  signedIn: Ref<boolean>
  email: Ref<string | null>
  api: ServerApi | null
  outbox: ReportOutbox | null
  photosOn: Ref<boolean>
  photos: PhotoOutbox | null
  placesOn: Ref<boolean>
  places: PlaceOutbox | null
  commentsOn: Ref<boolean>
  comments: CommentOutbox | null
  /** The reasons requireSignIn was asked with, in order. */
  signInRequests: SignInReason[]
  /**
   * What requireSignIn resolves with when the person is not signed in and a server is set. true also signs the fake in
   * (as `signedInAs`), as finishing the screen would.
   */
  signInResult: boolean
  signedInAs: string
  jobs: SyncJob[]
  triggers: SyncReason[]
  /** Set the engine state the screens read. */
  setSyncStatus(s: Partial<SyncStatus>): void
}

export interface FakeAccessOptions {
  configured?: boolean
  signedIn?: boolean
  email?: string
  api?: ServerApi | null
  outbox?: ReportOutbox | null
  photosOn?: boolean
  photos?: PhotoOutbox | null
  placesOn?: boolean
  places?: PlaceOutbox | null
  commentsOn?: boolean
  comments?: CommentOutbox | null
  signInResult?: boolean
}

/** A fake account side: configured, signed out, with an api that throws until scripted. */
export function createFakeAccountAccess(o: FakeAccessOptions = {}): FakeAccountAccess {
  const configured = ref(o.configured ?? true)
  const signedIn = ref(o.signedIn ?? false)
  const email = ref<string | null>(o.signedIn ? (o.email ?? 'a@example.com') : null)
  const status = shallowRef<SyncStatus>(idleStatus())
  const fake: FakeAccountAccess = {
    configured,
    signedIn,
    canWrite: computed(() => canWriteOwn({ configured: configured.value, signedIn: signedIn.value })),
    email,
    // the account signed in, named by its address as the store test kit names it (lib/reports/storeKit.ts)
    accountId: () => (signedIn.value ? `acct-${email.value ?? 'a'}` : null),
    api: o.api === undefined ? (configured.value ? fakeServerApi() : null) : o.api,
    outbox: o.outbox ?? null,
    photosOn: ref(o.photosOn ?? false),
    photos: o.photos ?? null,
    placesOn: ref(o.placesOn ?? false),
    places: o.places ?? null,
    commentsOn: ref(o.commentsOn ?? false),
    comments: o.comments ?? null,
    signInRequests: [],
    signInResult: o.signInResult ?? true,
    signedInAs: o.email ?? 'a@example.com',
    jobs: [],
    triggers: [],
    sync: {
      registerJob(job) {
        fake.jobs.push(job)
        return () => {
          fake.jobs = fake.jobs.filter((j) => j !== job)
        }
      },
      trigger(reason) {
        fake.triggers.push(reason)
      },
      status,
    },
    setSyncStatus(s) {
      status.value = { ...status.value, ...s }
    },
    async requireSignIn(reason) {
      fake.signInRequests.push(reason)
      if (signedIn.value) return true
      if (!configured.value) return false
      if (fake.signInResult) {
        signedIn.value = true
        email.value = fake.signedInAs
      }
      return fake.signInResult
    },
  }
  return fake
}

/** For `mount(C, { global: { provide: provideAccess(fake) } })`. */
export function provideAccess(fake: AccountAccess): Record<symbol, AccountAccess> {
  return { [ACCOUNT_ACCESS_KEY as symbol]: fake }
}

/** A ServerError as the client makes one for an api.md error code, for scripting a failing call. */
export function serverError(status: number, code: string, extra: { retryAfterMs?: number; reason?: string } = {}): ServerError {
  return new ServerError({
    kind: status === 401 ? 'unauthorised' : status === 429 ? 'rate_limited' : status >= 500 ? 'server' : status === 403 ? 'forbidden' : 'invalid',
    action: status === 401 ? 're_register' : status === 403 && code === 'not_signed_in' ? 'sign_in' : status === 429 || status === 503 ? 'wait_retry_after' : status >= 500 ? 'backoff' : 'permanent',
    retryable: status === 429 || status >= 500,
    status,
    code,
    detail: `${status} ${code}`,
    ...extra,
  })
}
