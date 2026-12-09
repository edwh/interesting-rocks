import { beforeEach, describe, expect, it } from 'vitest'
import type { UserStore } from '@rocks/core/ports'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { phoneLabel } from './label'
import { ACCOUNT_SESSION_KEY, UserDbAccountStore } from './record'

let user: UserStore
beforeEach(async () => {
  user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), 1)
})

describe('the remembered sign-in', () => {
  it('AU-ACCOUNT-40 it keeps the account, the pending sign-out and the account whose rows are here, and starts empty [REQ-07]', async () => {
    const s = new UserDbAccountStore(() => user)
    expect(await s.load()).toEqual({ account: null, pendingSignOut: false, lastSyncId: null })
    const rec = { account: { email: 'a@example.com', createdDay: '2026-12-01', reviewer: false, syncId: 'k3v9x2ab' }, pendingSignOut: false, lastSyncId: 'k3v9x2ab' }
    await s.save(rec)
    expect(await new UserDbAccountStore(() => user).load()).toEqual(rec)
    await s.save({ account: null, pendingSignOut: true, lastSyncId: 'k3v9x2ab' })
    expect(await s.load()).toEqual({ account: null, pendingSignOut: true, lastSyncId: 'k3v9x2ab' })
  })

  it('AU-ACCOUNT-41 damaged or unreadable text, or no database yet, reads as signed out and never throws [REQ-07]', async () => {
    await user.setSetting(ACCOUNT_SESSION_KEY, '{not json')
    expect((await new UserDbAccountStore(() => user).load()).account).toBeNull()
    await user.setSetting(ACCOUNT_SESSION_KEY, JSON.stringify({ account: { email: 5 }, pendingSignOut: 'yes' }))
    expect(await new UserDbAccountStore(() => user).load()).toEqual({ account: null, pendingSignOut: false, lastSyncId: null })
    expect(await new UserDbAccountStore(() => null).load()).toEqual({ account: null, pendingSignOut: false, lastSyncId: null })
    await expect(new UserDbAccountStore(() => null).save({ account: null, pendingSignOut: false, lastSyncId: null })).rejects.toThrow()
  })
})

describe('the phone label', () => {
  it('AU-ACCOUNT-42 a model in the user agent becomes the label, a reduced or missing one gives none, and it is cut to 40 characters [REQ-07]', () => {
    expect(phoneLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A) AppleWebKit/537.36')).toBe('Pixel 8')
    expect(phoneLabel('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36')).toBeUndefined()
    expect(phoneLabel('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36')).toBeUndefined()
    expect(phoneLabel(undefined)).toBeUndefined()
    expect(phoneLabel(`Mozilla/5.0 (Linux; Android 14; ${'Z'.repeat(60)}) x`)).toHaveLength(40)
  })
})
