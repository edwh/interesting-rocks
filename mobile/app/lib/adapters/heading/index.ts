import type { HeadingPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createCompassHeading } from './browser'
import { createPhoneHeading } from './phone'

export function createHeading(env: Pick<AdapterEnv, 'native' | 'clock'>): HeadingPort {
  return env.native ? createPhoneHeading(env.clock) : createCompassHeading(env.clock)
}
