import type { FilesPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserFiles } from './browser'
import { createPhoneFiles } from './phone'

export function createFiles(env: Pick<AdapterEnv, 'native'>): FilesPort {
  return env.native ? createPhoneFiles() : createBrowserFiles()
}
