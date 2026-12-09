// What the phone remembers about being signed in, so the account shows while offline. The server is the authority:
// SignInMachine re-reads GET /v1/me at start and on every return to the foreground.

import type { AccountInfo } from '../api/types'

export interface AccountRecord {
  account: AccountInfo | null
  /** A sign-out the server has not yet heard: signed out here, retried until the server answers. */
  pendingSignOut: boolean
  /**
   * The syncId of the account whose visited and wishlist rows this phone holds, kept across a sign-out. Signing in as an
   * account with another syncId is a switch: the old rows are put aside and the sync cursor cleared (api.md 17).
   */
  lastSyncId: string | null
}

/** The app keeps this in the user database settings (key account.session) or Prefs; core only needs these two calls. */
export interface AccountStore {
  load(): Promise<AccountRecord>
  save(record: AccountRecord): Promise<void>
}

export class MemoryAccountStore implements AccountStore {
  private rec: AccountRecord = { account: null, pendingSignOut: false, lastSyncId: null }
  saves = 0
  async load(): Promise<AccountRecord> {
    return { ...this.rec }
  }
  async save(record: AccountRecord): Promise<void> {
    this.saves++
    this.rec = { ...record }
  }
}
