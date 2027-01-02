import type { PositionPort } from '@rocks/core/ports'
import { isIosPlatform } from '../env'
import type { AdapterEnv } from '../env'
import { createBrowserPosition } from './browser'
import { createPhonePosition } from './phone'

export function createPosition(env: Pick<AdapterEnv, 'native'> & { ios?: boolean }): PositionPort {
  return env.native ? createPhonePosition(env.ios ?? isIosPlatform()) : createBrowserPosition()
}
