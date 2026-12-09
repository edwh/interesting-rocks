import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdBannerEvent } from '@rocks/core/ports'
import { pluginProxy } from '../testing'
import { createAbsentAdNetwork } from './browser'
import { FakeAdNetwork } from './fake'
import { createAdNetwork } from './index'
import { consentInfo, createPhoneAdNetwork } from './phone'

// Google's published test unit: the only unit any test or debug build names.
const TEST_UNIT = 'ca-app-pub-3940256099942544/6300978111'

const plugin = vi.hoisted(() => ({
  calls: [] as { name: string; arg: unknown }[],
  listeners: new Map<string, (info: unknown) => void>(),
  removed: [] as string[],
  consent: { status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' },
}))
vi.mock('@capacitor-community/admob', () => {
  const rec = (name: string, answer: (arg: unknown) => unknown = () => undefined) => async (arg: unknown) => {
    plugin.calls.push({ name, arg })
    return answer(arg)
  }
  return {
    AdMob: pluginProxy({
      requestConsentInfo: rec('requestConsentInfo', () => plugin.consent),
      showConsentForm: rec('showConsentForm', () => ({ ...plugin.consent, status: 'OBTAINED', canRequestAds: true })),
      showPrivacyOptionsForm: rec('showPrivacyOptionsForm'),
      initialize: rec('initialize'),
      getAdaptiveBannerSize: rec('getAdaptiveBannerSize', () => ({ width: 411, height: 64 })),
      showBanner: rec('showBanner'),
      hideBanner: rec('hideBanner'),
      resumeBanner: rec('resumeBanner'),
      removeBanner: rec('removeBanner'),
      addListener: async (event: string, fn: (info: unknown) => void) => {
        plugin.listeners.set(event, fn)
        return { remove: async () => void plugin.removed.push(event) }
      },
    }),
  }
})

const g = globalThis as { Capacitor?: unknown }
let saved: unknown
beforeEach(() => {
  plugin.calls.length = 0
  plugin.listeners.clear()
  plugin.removed.length = 0
  saved = g.Capacitor
})
afterEach(() => {
  g.Capacitor = saved
})

describe('the advertising network port (decision I-38)', () => {
  it('AU-ADAPT-ADNET-01 the phone hands the kit the unit, the adaptive size, the bottom position and no margin; nothing of the person [REQ-18]', async () => {
    await import('@capacitor-community/admob')
    const p = createPhoneAdNetwork(TEST_UNIT)
    expect(p.absent).toBeNull()
    await p.initialize()
    expect(await p.adaptiveHeight(411.7)).toBe(64)
    await p.showBanner()
    await p.hideBanner()
    await p.resumeBanner()
    await p.removeBanner()
    expect(plugin.calls).toEqual([
      { name: 'initialize', arg: {} },
      { name: 'getAdaptiveBannerSize', arg: { width: 411 } },
      { name: 'showBanner', arg: { adId: TEST_UNIT, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER', margin: 0 } },
      { name: 'hideBanner', arg: undefined },
      { name: 'resumeBanner', arg: undefined },
      { name: 'removeBanner', arg: undefined },
    ])
    // no child-directed tag, no testing devices, no keywords or content address in anything handed over
    expect(JSON.stringify(plugin.calls)).not.toMatch(/tagFor|testingDevices|keywords|contentUrl|npa|location/)
  })

  it('AU-ADAPT-ADNET-02 the consent kit\'s answers are read into the port\'s own words [REQ-18]', async () => {
    const p = createPhoneAdNetwork(TEST_UNIT)
    expect(await p.requestConsentInfo()).toEqual({ status: 'required', formAvailable: true, canRequestAds: false, privacyOptionsRequired: true })
    expect(await p.showConsentForm()).toEqual({ status: 'obtained', formAvailable: true, canRequestAds: true, privacyOptionsRequired: true })
    await p.showPrivacyOptionsForm()
    expect(plugin.calls.map((c) => c.name)).toEqual(['requestConsentInfo', 'showConsentForm', 'showPrivacyOptionsForm'])
    expect(consentInfo({ status: 'NOT_REQUIRED', canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED' })).toEqual({
      status: 'not_required',
      formAvailable: false,
      canRequestAds: true,
      privacyOptionsRequired: false,
    })
    expect(consentInfo({ status: 'SOMETHING_NEW', canRequestAds: false, privacyOptionsRequirementStatus: 'UNKNOWN' }).status).toBe('unknown')
  })

  it('AU-ADAPT-ADNET-03 the banner\'s events arrive as loaded, failed (with the kit\'s code and words) and size; stopping removes the listeners [REQ-18]', async () => {
    const p = createPhoneAdNetwork(TEST_UNIT)
    const got: AdBannerEvent[] = []
    const stop = p.onBanner((e) => got.push(e))
    await vi.waitFor(() => expect(plugin.listeners.size).toBe(3))
    plugin.listeners.get('bannerAdLoaded')?.(undefined)
    plugin.listeners.get('bannerAdFailedToLoad')?.({ code: 3, message: 'No fill.' })
    plugin.listeners.get('bannerAdSizeChanged')?.({ width: 411, height: 64 })
    expect(got).toEqual([{ kind: 'loaded' }, { kind: 'failed', reason: '3 No fill.' }, { kind: 'size', width: 411, height: 64 }])
    stop()
    plugin.listeners.get('bannerAdLoaded')?.(undefined)
    expect(got).toHaveLength(3)
    await vi.waitFor(() => expect(plugin.removed.sort()).toEqual(['bannerAdFailedToLoad', 'bannerAdLoaded', 'bannerAdSizeChanged']))
  })

  it('AU-ADAPT-ADNET-04 absent (browser, iPhone, a release without the kit): says why, every call rejects, nothing is listened to [REQ-18]', async () => {
    for (const why of ['browser', 'iphone', 'no_kit'] as const) {
      for (const port of [createAbsentAdNetwork(why), new FakeAdNetwork(why)]) {
        expect(port.absent).toBe(why)
        await expect(port.requestConsentInfo()).rejects.toThrow()
        await expect(port.showBanner()).rejects.toThrow()
        expect(() => port.onBanner(() => undefined)()).not.toThrow()
      }
    }
  })

  it('AU-ADAPT-ADNET-05 which port a copy of the app gets: none in a browser or on an iPhone, none on Android without a unit or without the plugin, the phone\'s otherwise [REQ-18]', () => {
    expect(createAdNetwork({ native: false, unit: TEST_UNIT }).absent).toBe('browser')
    expect(createAdNetwork({ native: true, platform: 'ios', unit: TEST_UNIT }).absent).toBe('iphone')
    g.Capacitor = { isPluginAvailable: (n: string) => n === 'AdMob' }
    expect(createAdNetwork({ native: true, platform: 'android', unit: '' }).absent).toBe('no_kit')
    expect(createAdNetwork({ native: true, platform: 'android', unit: TEST_UNIT }).absent).toBeNull()
    g.Capacitor = { isPluginAvailable: () => false }
    expect(createAdNetwork({ native: true, platform: 'android', unit: TEST_UNIT }).absent).toBe('no_kit')
    g.Capacitor = undefined
    expect(createAdNetwork({ native: true, platform: 'android', unit: TEST_UNIT }).absent).toBe('no_kit')
  })
})
