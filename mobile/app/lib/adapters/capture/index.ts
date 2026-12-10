import type { CapturePort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserCapture } from './browser'
import { createPhoneCapture } from './phone'

export function createCapture(env: Pick<AdapterEnv, 'native'>): CapturePort {
  return env.native ? createPhoneCapture() : createBrowserCapture()
}
