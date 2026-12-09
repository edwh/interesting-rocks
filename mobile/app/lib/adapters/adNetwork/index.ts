import type { AdNetworkPort } from '@rocks/core/ports'
import { nativePlatform } from '../env'
import { createAbsentAdNetwork } from './browser'
import { adPluginPresent, createPhoneAdNetwork } from './phone'

/**
 * The advertising network (decision I-38). A phone build with Google's kit has one: on Android a debug build, and a
 * release given the AdMob ids (its banner unit is `unit`); on an iPhone or iPad a build the CircleCI job made with
 * adverts (its banner unit is `unitIos`; scripts/app/ios-ads.mjs). In a browser, and in a phone build without the kit
 * (no unit, or the plugin not registered by the native side), there is none, and the slot stays as it was: the owner's
 * own advertisements, else the placeholder.
 */
export function createAdNetwork(env: { native: boolean; unit: string; unitIos?: string; platform?: 'android' | 'ios' | 'web' }): AdNetworkPort {
  if (!env.native) return createAbsentAdNetwork('browser')
  const platform = (env.platform ?? nativePlatform()) === 'ios' ? 'ios' : 'android'
  const unit = (platform === 'ios' ? env.unitIos ?? '' : env.unit).trim()
  if (unit === '' || !adPluginPresent()) return createAbsentAdNetwork('no_kit')
  return createPhoneAdNetwork(unit, platform)
}
