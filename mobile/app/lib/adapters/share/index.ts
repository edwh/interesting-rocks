import type { SharePort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserShare } from './browser'
import { createPhoneShare } from './phone'

export function createShare(env: Pick<AdapterEnv, 'native'>): SharePort {
  return env.native ? createPhoneShare() : createBrowserShare()
}
