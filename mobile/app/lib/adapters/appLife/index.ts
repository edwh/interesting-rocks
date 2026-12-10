import type { AppLifePort } from '@rocks/core/ports'
import type { AdapterEnv } from '../env'
import { createBrowserAppLife } from './browser'
import { createPhoneAppLife } from './phone'

export function createAppLife(env: Pick<AdapterEnv, 'native' | 'config'> & { launchFragment?: string; launchUrl?: string }): AppLifePort {
  if (env.native) return createPhoneAppLife()
  return createBrowserAppLife({
    version: env.config.version,
    build: env.config.versionCode,
    websiteUrl: env.config.websiteUrl,
    launchFragment: env.launchFragment,
    launchUrl: env.launchUrl,
  })
}
