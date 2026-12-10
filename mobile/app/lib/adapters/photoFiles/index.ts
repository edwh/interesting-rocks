import type { PhotoFilesPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserPhotoFiles } from './browser'
import { createPhonePhotoFiles } from './phone'

export function createPhotoFiles(env: Pick<AdapterEnv, 'native'>): PhotoFilesPort {
  return env.native ? createPhonePhotoFiles() : createBrowserPhotoFiles()
}
