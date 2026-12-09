import type { NetworkPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserNetwork } from './browser'
import { createPhoneNetwork } from './phone'

export function createNetwork(env: Pick<AdapterEnv, 'native'>): NetworkPort {
  return env.native ? createPhoneNetwork() : createBrowserNetwork()
}
