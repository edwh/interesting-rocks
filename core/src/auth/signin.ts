// SignInMachine (architecture 5.4): idle, sending, waiting, done, expired, error, with a per-wait counter. Every await
// inside a wait compares its ticket with the counter afterwards and returns silently when a newer wait, a sign-out, a
// link opened in the app or "change email address" has moved the counter on. The protocol, limits and error codes are
// api.md's; this machine only follows them. Nothing here logs the address, the link or the token (REQ-14).

import type { AccountInfo } from '../api/types'
import type { Cancel, Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import { ServerError } from '../server/error'
import type { ServerApi } from '../server/api'
import { normaliseEmail } from './email'
import type { AccountStore } from './session'

export interface SignInDelays {
  signInPollMs: number
  signInGiveUpMs: number
}
export const DEFAULT_SIGNIN_DELAYS: SignInDelays = { signInPollMs: 3000, signInGiveUpMs: 900000 }

export type SignInState =
  | { kind: 'idle' }
  | { kind: 'sending'; email: string }
  | { kind: 'waiting'; email: string; /** Asked for by a link opened anywhere but here. */ code?: string; request: string; expiresAt: string; startedAt: number }
  | { kind: 'done'; account: AccountInfo }
  | { kind: 'expired'; email: string }
  | { kind: 'error'; code: string; email?: string; retryAfterMs?: number }

export interface SignInDeps {
  api: Pick<ServerApi, 'signIn' | 'me'>
  clock: Clock
  store: AccountStore
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
  delays: SignInDelays
  /** Called before asking for a link: makes sure this install has a device token (DeviceIdentity.ensure). */
  ensureDevice?: () => Promise<unknown>
}

/**
 * What became of a sign-in link opened in the app: this phone is signed in; the link was spent or expired; it was asked
 * for on another phone (and has signed nobody in); the server could not be asked; or something newer took over.
 */
export type LinkOutcome = 'signed_in' | 'link_used_or_expired' | 'link_for_other_device' | 'failed' | 'overtaken'

/** prev and next are the account before and after. `switched` is true when next is another account (another syncId) than the one whose rows this phone holds. */
export type AccountChange = (prev: AccountInfo | null, next: AccountInfo | null, switched: boolean) => void

export class SignInMachine {
  private readonly d: SignInDeps
  private current: SignInState = { kind: 'idle' }
  private counter = 0
  private cancelSleep: Cancel | null = null
  private listeners: ((s: SignInState) => void)[] = []
  private changeListeners: AccountChange[] = []

  constructor(deps: SignInDeps) {
    this.d = deps
  }

  state(): SignInState {
    return this.current
  }
  subscribe(cb: (s: SignInState) => void): Cancel {
    this.listeners.push(cb)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== cb)
    }
  }
  onAccountChange(cb: AccountChange): Cancel {
    this.changeListeners.push(cb)
    return () => {
      this.changeListeners = this.changeListeners.filter((x) => x !== cb)
    }
  }

  /**
   * At app start: show the remembered account at once, then ask the server. `ask: false` (a start with no connection) only
   * shows the remembered account; the caller asks later with onForeground.
   */
  async start(o: { ask?: boolean } = {}): Promise<void> {
    const rec = await this.d.store.load()
    if (rec.account && !rec.pendingSignOut) this.set({ kind: 'done', account: rec.account })
    if (o.ask !== false) await this.onForeground()
  }

  /** Ask for a link by email. Taken only from idle, expired and error. */
  async submit(raw: string): Promise<void> {
    const k = this.current.kind
    if (k !== 'idle' && k !== 'expired' && k !== 'error') return
    const email = normaliseEmail(raw)
    if (email === null) {
      this.set({ kind: 'error', code: 'bad_email' })
      return
    }
    const ticket = this.newWait()
    this.set({ kind: 'sending', email })
    try {
      await this.d.ensureDevice?.()
      // A sign-out the server has not heard goes first: sent later, it would withdraw the link asked for now (review 3 AR-04).
      await this.settlePendingSignOut()
      if (ticket !== this.counter) return
      const res = await this.d.api.signIn.start(email)
      if (ticket !== this.counter) return
      this.set({ kind: 'waiting', email, ...(res.code ? { code: res.code } : {}), request: res.request, expiresAt: res.expiresAt, startedAt: this.d.clock.now() })
      void this.waitLoop(ticket, email, res.request, this.d.clock.now())
    } catch (e) {
      if (ticket !== this.counter) return
      this.fail(e, email)
    }
  }

  /** "Change email address": stop waiting. The emailed link may still sign this device in; a foreground read finds that. */
  stopWaiting(): void {
    if (this.current.kind !== 'waiting') return
    this.newWait()
    this.set({ kind: 'idle' })
  }

  /**
   * A sign-in link opened in the app (the caller has parsed it with parseSignInLink). Anyone can have a link sent to
   * anyone's address, so a link may be a stranger's: the server signs in only the phone that asked, and a phone that is
   * already signed in stays exactly as it is unless the link was its own.
   */
  async openLink(token: string): Promise<LinkOutcome> {
    const signedIn = this.current.kind === 'done'
    const ticket = this.newWait()
    const email = 'email' in this.current && typeof this.current.email === 'string' ? this.current.email : ''
    if (!signedIn) this.set({ kind: 'sending', email })
    const refuse = (outcome: LinkOutcome): LinkOutcome => {
      if (!signedIn) this.set({ kind: 'error', code: outcome })
      return outcome
    }
    try {
      await this.d.ensureDevice?.()
      await this.settlePendingSignOut()
      if (ticket !== this.counter) return 'overtaken'
      await this.d.api.signIn.approve(token)
      if (ticket !== this.counter) return 'overtaken'
      const me = await this.d.api.me()
      if (ticket !== this.counter) return 'overtaken'
      if (!me.signedIn || !me.account) return refuse('link_for_other_device')
      await this.adopt(me.account)
      return 'signed_in'
    } catch (e) {
      if (ticket !== this.counter) return 'overtaken'
      if (e instanceof ServerError && e.code === 'link_invalid') return refuse(e.reason === 'other_device' ? 'link_for_other_device' : 'link_used_or_expired')
      if (!signedIn) this.fail(e)
      return 'failed'
    }
  }

  /** The app returned to the foreground (or the device was re-registered): re-read the sign-in state from the server. */
  async onForeground(): Promise<void> {
    const rec = await this.d.store.load()
    if (rec.pendingSignOut) {
      // While a new sign-in is under way the old sign-out waits: sent now it would withdraw the new link, and a me() read now
      // would sign the old account back in. The wait itself finds the approval; stopping it lets the next return send it.
      if (this.current.kind === 'waiting' || this.current.kind === 'sending') return
      await this.tellServerSignedOut(rec.account, rec.lastSyncId)
      return
    }
    if (this.current.kind === 'sending') return
    const t = this.counter
    let me
    try {
      me = await this.d.api.me()
    } catch (e) {
      this.d.log.debug('signin', `foreground read failed: ${e instanceof ServerError ? e.kind : 'error'}`)
      return
    }
    if (this.counter !== t) return
    if (me.signedIn && me.account) {
      if (this.current.kind === 'done' && this.current.account.syncId === me.account.syncId && this.current.account.email === me.account.email) return
      this.newWait()
      await this.adopt(me.account)
    } else if (this.current.kind === 'done') {
      this.newWait()
      await this.clearSession()
      this.set({ kind: 'idle' })
    }
  }

  /** Sign out here at once and tell the server; a sign-out the server did not hear is remembered and sent later. Local data stays. */
  async signOut(): Promise<void> {
    this.newWait()
    const rec = await this.d.store.load()
    await this.d.store.save({ account: null, pendingSignOut: true, lastSyncId: rec.lastSyncId })
    this.set({ kind: 'idle' })
    if (rec.account) this.emitChange(rec.account, null, false)
    await this.tellServerSignedOut(null, rec.lastSyncId)
  }

  // ---- internals ----

  /** Sends a remembered sign-out before a new sign-in asks the server anything. One that cannot be sent stays remembered. */
  private async settlePendingSignOut(): Promise<void> {
    const rec = await this.d.store.load()
    if (rec.pendingSignOut) await this.tellServerSignedOut(rec.account, rec.lastSyncId)
  }

  private async tellServerSignedOut(_account: AccountInfo | null, lastSyncId: string | null): Promise<void> {
    try {
      await this.d.api.signIn.signOut()
    } catch (e) {
      this.d.log.debug('signin', `sign-out not yet heard by the server: ${e instanceof ServerError ? e.kind : 'error'}`)
      return
    }
    await this.d.store.save({ account: null, pendingSignOut: false, lastSyncId })
    if (this.current.kind === 'done') this.set({ kind: 'idle' })
  }

  private newWait(): number {
    this.cancelSleep?.()
    this.cancelSleep = null
    return ++this.counter
  }

  private sleep(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const cancel = this.d.clock.after(Math.max(0, ms), () => {
        this.cancelSleep = null
        resolve(true)
      })
      this.cancelSleep = () => {
        cancel()
        resolve(false)
      }
    })
  }

  private async waitLoop(ticket: number, email: string, request: string, startedAt: number): Promise<void> {
    let delay = this.d.delays.signInPollMs
    for (;;) {
      if (!(await this.sleep(delay))) return
      if (ticket !== this.counter) return
      if (this.d.clock.now() - startedAt >= this.d.delays.signInGiveUpMs) {
        this.set({ kind: 'expired', email })
        return
      }
      delay = this.d.delays.signInPollMs
      try {
        const r = await this.d.api.signIn.poll(request)
        if (ticket !== this.counter) return
        if (r.status === 'pending') continue
        if (r.status === 'approved') {
          await this.finishApproved(ticket, r.account, email)
          return
        }
        // expired or unknown: the request may have been withdrawn because another link already signed this device in
        if (await this.alreadySignedIn(ticket)) return
        if (ticket !== this.counter) return
        this.set({ kind: 'expired', email })
        return
      } catch (e) {
        if (ticket !== this.counter) return
        if (e instanceof ServerError) {
          if (e.kind === 'unauthorised') {
            this.set({ kind: 'expired', email })
            return
          }
          if (e.kind === 'rate_limited' || e.action === 'wait_retry_after') {
            delay = Math.max(delay, e.retryAfterMs ?? delay)
            continue
          }
          if (e.retryable || e.kind === 'unreachable' || e.kind === 'timeout' || e.kind === 'bad_response') continue
          this.fail(e, email)
          return
        }
        this.d.log.warn('signin', 'poll failed locally')
        continue
      }
    }
  }

  private async finishApproved(ticket: number, fromPoll: AccountInfo, email: string): Promise<void> {
    let acct: AccountInfo | null = fromPoll
    try {
      const me = await this.d.api.me()
      if (ticket !== this.counter) return
      acct = me.signedIn && me.account ? me.account : null
    } catch {
      if (ticket !== this.counter) return // the poll's own answer stands when me() cannot be read
    }
    if (acct === null) {
      this.set({ kind: 'expired', email })
      return
    }
    await this.adopt(acct)
  }

  private async alreadySignedIn(ticket: number): Promise<boolean> {
    try {
      const me = await this.d.api.me()
      if (ticket !== this.counter) return true
      if (me.signedIn && me.account) {
        await this.adopt(me.account)
        return true
      }
    } catch {
      // no answer: carry on as expired
    }
    return false
  }

  private async adopt(next: AccountInfo): Promise<void> {
    const rec = await this.d.store.load()
    const prev = rec.account
    const switched = rec.lastSyncId !== null && rec.lastSyncId !== next.syncId
    await this.d.store.save({ account: next, pendingSignOut: false, lastSyncId: next.syncId })
    this.set({ kind: 'done', account: next })
    if (prev === null || prev.syncId !== next.syncId || prev.email !== next.email) this.emitChange(prev, next, switched)
  }

  private async clearSession(): Promise<void> {
    const rec = await this.d.store.load()
    await this.d.store.save({ account: null, pendingSignOut: false, lastSyncId: rec.lastSyncId })
    if (rec.account) this.emitChange(rec.account, null, false)
  }

  private fail(e: unknown, email?: string): void {
    const st: SignInState = { kind: 'error', code: errorCode(e), ...(email !== undefined ? { email } : {}) }
    if (e instanceof ServerError && e.retryAfterMs !== undefined) st.retryAfterMs = e.retryAfterMs
    this.set(st)
  }

  private set(s: SignInState): void {
    this.current = s
    this.d.log.debug('signin', `state ${s.kind}${s.kind === 'error' ? ` ${s.code}` : ''}`)
    for (const cb of [...this.listeners]) cb(s)
  }

  private emitChange(prev: AccountInfo | null, next: AccountInfo | null, switched: boolean): void {
    for (const cb of [...this.changeListeners]) cb(prev, next, switched)
  }
}

/** The code the screen words (ux.md maps each to one sentence). */
export function errorCode(e: unknown): string {
  if (!(e instanceof ServerError)) return 'unreachable'
  if (e.code && ['bad_email', 'mail_failed', 'rate_limited', 'upgrade_required', 'invalid_token', 'link_invalid', 'too_large'].includes(e.code)) return e.code
  if (e.kind === 'unreachable' || e.kind === 'timeout' || e.kind === 'not_configured' || e.kind === 'server') return e.kind
  return e.code ?? e.kind
}
