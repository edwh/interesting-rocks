import type { HapticsPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserHaptics } from './browser'
import { createPhoneHaptics } from './phone'

export function createHaptics(env: Pick<AdapterEnv, 'native'>): HapticsPort {
  return env.native ? createPhoneHaptics() : createBrowserHaptics()
}
