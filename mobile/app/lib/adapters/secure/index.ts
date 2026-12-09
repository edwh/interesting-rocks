import type { Prefs, SecureStore } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserSecureStore } from './browser'
import { createPhoneSecureStore } from './phone'

export function createSecureStore(env: Pick<AdapterEnv, 'native'>, prefs: Prefs): SecureStore {
  return env.native ? createPhoneSecureStore() : createBrowserSecureStore(prefs)
}
