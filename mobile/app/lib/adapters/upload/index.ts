import type { UploadPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserUpload } from './browser'
import { createPhoneUpload } from './phone'

export function createUpload(env: Pick<AdapterEnv, 'native'>): UploadPort {
  return env.native ? createPhoneUpload() : createBrowserUpload()
}
