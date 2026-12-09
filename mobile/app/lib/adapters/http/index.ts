import type { HttpPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserHttp } from './browser'
import { createPhoneHttp } from './phone'

export function createHttp(env: Pick<AdapterEnv, 'native' | 'clock'>): HttpPort {
  return env.native ? createPhoneHttp(env.clock) : createBrowserHttp(env.clock)
}
