// For store and component tests: the account store as it is once stage B has restored a sign-in (a server address is set
// and the server last said this phone is signed in), or signed out again. Only tests import this.
import type { Pinia } from 'pinia'
import { useAccountStore } from '~/stores/account'

export function signInForTest(pinia?: Pinia, email = 'a@example.org'): void {
  const a = useAccountStore(pinia)
  a.configured = true
  a.account = { email, createdDay: '2026-12-01', reviewer: false, syncId: 'sync-test' }
}

export function signOutForTest(pinia?: Pinia): void {
  useAccountStore(pinia).account = null
}
