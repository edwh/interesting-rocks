import type { PositionPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserPosition } from './browser'
import { createPhonePosition } from './phone'

export function createPosition(env: Pick<AdapterEnv, 'native'>): PositionPort {
  return env.native ? createPhonePosition() : createBrowserPosition()
}
