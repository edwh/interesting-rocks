import type { AdNetworkPort } from '@rocks/core/ports'
import { nativePlatform } from '../env'
import { createAbsentAdNetwork } from './browser'
import { adPluginPresent, createPhoneAdNetwork } from './phone'

/**
 * The advertising network (decision I-38). Only an Android build with Google's kit has one: a debug build, and a release
 * given the AdMob ids (its banner unit is `unit`). In a browser, on an iPhone or iPad, and in an Android release made
 * without the ids there is none, and the slot stays as it was: the owner's own advertisements, else the placeholder.
 */
export function createAdNetwork(env: { native: boolean; unit: string; platform?: 'android' | 'ios' | 'web' }): AdNetworkPort {
  if (!env.native) return createAbsentAdNetwork('browser')
  const platform = env.platform ?? nativePlatform()
  if (platform === 'ios') return createAbsentAdNetwork('iphone')
  if (env.unit.trim() === '' || !adPluginPresent()) return createAbsentAdNetwork('no_kit')
  return createPhoneAdNetwork(env.unit.trim())
}
