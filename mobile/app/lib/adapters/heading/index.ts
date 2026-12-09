import type { HeadingPort } from '@rocks/core/ports'
import { isIosPlatform } from '../env'
import type { AdapterEnv } from '../env'
import { createCompassHeading } from './browser'
import { createPhoneHeading } from './phone'

/** `ios`: an iPhone (I-22), whose compass comes on another event; omitted, read from the shell. */
export function createHeading(env: Pick<AdapterEnv, 'native' | 'clock'> & { ios?: boolean }): HeadingPort {
  return env.native ? createPhoneHeading(env.clock, env.ios ?? isIosPlatform()) : createCompassHeading(env.clock)
}
