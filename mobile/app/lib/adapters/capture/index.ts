import type { CapturePort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserCapture } from './browser'
import { createPhoneCapture, type MediaShape } from './phone'

export type { MediaShape }

/** `inspect` (debug builds only) is told the shape of each answer of the camera plugin; see phone.ts's MediaShape. */
export function createCapture(env: Pick<AdapterEnv, 'native'>, inspect?: (shape: MediaShape) => void): CapturePort {
  return env.native ? createPhoneCapture({ inspect }) : createBrowserCapture()
}
