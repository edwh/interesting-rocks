import type { AppLog, LinksPort } from '@rocks/core/ports'
import { isIosPlatform } from '../env'
import type { AdapterEnv } from '../env'
import { createBrowserLinks } from './browser'
import { createPhoneLinks } from './phone'

/** `ios`: an iPhone (I-22), whose directions open Apple Maps; omitted, read from the shell. */
export function createLinks(env: Pick<AdapterEnv, 'native'> & { ios?: boolean }, log: Pick<AppLog, 'warn'>): LinksPort {
  return env.native ? createPhoneLinks(log, globalThis.window, env.ios ?? isIosPlatform()) : createBrowserLinks(log)
}
