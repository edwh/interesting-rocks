// What the phone remembers about being signed in, so the account shows while offline (the server stays the authority: the
// sign-in machine re-reads it at start and on every return to the foreground). It lives in the user database settings (key
// account.session) because `lastSyncId` belongs with the marks rows it describes, and a restored backup brings both.
// The device token is not here: it is in the secure store (DeviceIdentity).
import type { AccountRecord, AccountStore } from '@rocks/core/auth'
import type { UserStore } from '@rocks/core/ports'

export const ACCOUNT_SESSION_KEY = 'account.session'

const EMPTY = (): AccountRecord => ({ account: null, pendingSignOut: false, lastSyncId: null })

type SettingsStore = Pick<UserStore, 'getSetting' | 'setSetting'>

export class UserDbAccountStore implements AccountStore {
  private readonly user: () => SettingsStore | null
  constructor(user: () => SettingsStore | null) {
    this.user = user
  }

  async load(): Promise<AccountRecord> {
    const store = this.user()
    if (store === null) return EMPTY()
    let text: string | null
    try {
      text = await store.getSetting(ACCOUNT_SESSION_KEY)
    } catch {
      return EMPTY()
    }
    if (text === null) return EMPTY()
    try {
      const v = JSON.parse(text) as Partial<AccountRecord> | null
      const a = v?.account
      const account =
        a && typeof a.email === 'string' && typeof a.syncId === 'string'
          ? { email: a.email, syncId: a.syncId, createdDay: typeof a.createdDay === 'string' ? a.createdDay : '', reviewer: a.reviewer === true }
          : null
      return { account, pendingSignOut: v?.pendingSignOut === true, lastSyncId: typeof v?.lastSyncId === 'string' ? v.lastSyncId : null }
    } catch {
      return EMPTY()
    }
  }

  async save(record: AccountRecord): Promise<void> {
    const store = this.user()
    if (store === null) throw new Error('the user database is not open')
    await store.setSetting(ACCOUNT_SESSION_KEY, JSON.stringify(record))
  }
}
