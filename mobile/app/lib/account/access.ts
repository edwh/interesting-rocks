// What the screens need from the account side, in one place (milestone 4, task app-account). A screen that sends
// something to the server (Log a visit, My reports, Suggest a data source, the account pages) asks for this and never
// builds a ServerClient, reads a token or knows how the sign-in is kept. The real one is built in stage B by
// lib/account/wire.ts and provided by plugins/boot.client.ts; component tests provide the fake of ./fake.ts under the
// same key, so a screen is tested without a server, a database or a router.
import { inject } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import type { CommentOutbox } from '@rocks/core/comments'
import type { PhotoOutbox } from '@rocks/core/photos'
import type { PlaceOutbox } from '@rocks/core/proposals'
import type { ReportOutbox } from '@rocks/core/reports'
import type { ServerApi } from '@rocks/core/server'
import type { SyncJob, SyncReason, SyncStatus } from '@rocks/core/sync'

/** Why the person is being asked to sign in; the sign-in screen may word its lede from it later. Free text keys. */
export type SignInReason = 'report' | 'reports' | 'suggest' | 'account' | 'menu' | 'settings' | (string & {})

export interface SyncAccess {
  /**
   * Adds a job to the sync engine (it runs after the jobs already there, in registration order). Works before the
   * engine has started: the job is simply in the list when it does. Returns a function that removes it again.
   */
  registerJob(job: SyncJob): () => void
  /** Asks for a run for this reason (architecture.md 8.1). 'enqueue' after a local write that needs sending. */
  trigger(reason: SyncReason): void
  /** The engine's state (running, retry time, needs sign-in, needs upgrade, one entry per job). Reactive. */
  readonly status: Readonly<Ref<SyncStatus>>
}

/**
 * Decision I-25 (REQ-09 as changed on 9 December 2026): without an account the app is for looking. The person's own
 * things (visited, want to visit, Log a visit and its draft, Mark visited on a nearby alert) are written only when they
 * are signed in, and never in a copy of the app with no server address. Every such write goes through this one rule:
 * the stores refuse a write when it is false, and the screens ask for sign-in first.
 */
export function canWriteOwn(s: { configured: boolean; signedIn: boolean }): boolean {
  return s.configured && s.signedIn
}

export interface AccountAccess {
  /** A server address is set in this copy of the app. When false every server feature says so plainly and stays quiet. */
  readonly configured: Readonly<Ref<boolean>>
  /** Signed in on this phone, as the server last said (remembered across restarts, so right while offline). */
  readonly signedIn: Readonly<Ref<boolean>>
  /** The person may write their own things: `canWriteOwn` of the two above (I-25). */
  readonly canWrite: Readonly<Ref<boolean>>
  /** The signed-in address, or null. */
  readonly email: Readonly<Ref<string | null>>
  /**
   * The syncId of the account signed in now, or null (nobody, or the account side not built yet). Read it when it is used.
   * What a person agrees to, and the visit logs they keep for later, belong to this account (review 4, A2 and A3).
   */
  accountId(): string | null
  /** The typed server API; null when no server address is set. Every method throws ServerError, never a raw message. */
  readonly api: ServerApi | null
  /**
   * The report outbox over the user database; null until the user database is open. Read it when it is used, not when
   * the screen is set up. Its sends happen only through the 'outbox' sync job.
   */
  readonly outbox: ReportOutbox | null
  /**
   * The server has photos switched on (E03's features.photos, photos.md 6.2). Every photo screen shows only while this is
   * true; false or never said, every screen is as it was before photos.
   */
  readonly photosOn: Readonly<Ref<boolean>>
  /** The photo outbox; null until stage B. Read it when it is used. */
  readonly photos: PhotoOutbox | null
  /**
   * The server has adding places switched on (E03's features.places, new-places.md 4.2). The ways in to Add a place (the
   * Menu row, the Your places button, the list's line) show only while this is true; places already made stay either way.
   */
  readonly placesOn: Readonly<Ref<boolean>>
  /** The place outbox (the person's proposals); null until stage B. Read it when it is used. */
  readonly places: PlaceOutbox | null
  /**
   * The server has comments switched on (E03's features.comments, comments.md 4.2). The card's Comments section, Add a
   * comment and My reports' two tabs show only while this is true (the tabs also while the phone holds any of the person's
   * comments); comments already made stay either way.
   */
  readonly commentsOn: Readonly<Ref<boolean>>
  /** The comment outbox (the person's own comments); null until stage B. Read it when it is used. */
  readonly comments: CommentOutbox | null
  readonly sync: SyncAccess
  /**
   * Takes the person to the sign-in screen (ROUTE.SIGNIN) when they are not signed in, and resolves true once they are,
   * false when they leave without signing in. Resolves true at once when already signed in, and false at once when no
   * server address is set (the screen then says so). The sign-in screen returns them to where they started.
   */
  requireSignIn(reason: SignInReason): Promise<boolean>
}

/** The key the real access is provided under; tests provide the fake under the same key. */
export const ACCOUNT_ACCESS_KEY: InjectionKey<AccountAccess> = Symbol('rocks.accountAccess')

/** The account side for a screen. Works inside a component's setup and inside a setup store. */
export function useAccountAccess(): AccountAccess {
  const a = inject(ACCOUNT_ACCESS_KEY, null)
  if (a === null) throw new Error('useAccountAccess: no account access provided. Is the boot plugin installed?')
  return a
}
