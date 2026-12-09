import type { Prefs } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserPrefs } from './browser'
import { createPhonePrefs } from './phone'

export function createPrefs(env: Pick<AdapterEnv, 'native'>): Prefs {
  return env.native ? createPhonePrefs() : createBrowserPrefs()
}
