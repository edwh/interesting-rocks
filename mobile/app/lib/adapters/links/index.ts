import type { AppLog, LinksPort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserLinks } from './browser'
import { createPhoneLinks } from './phone'

export function createLinks(env: Pick<AdapterEnv, 'native'>, log: Pick<AppLog, 'warn'>): LinksPort {
  return env.native ? createPhoneLinks(log) : createBrowserLinks(log)
}
