import type { AdBannerEvent, AdConsentInfo, AdNetworkAbsence, AdNetworkPort, Cancel } from '@rocks/core/ports'

/**
 * No advertising network (decision I-38). This copy of the app has no Google kit: the web app in a browser, the iPhone
 * and iPad app (the plugin is not in it), or an Android release made without the AdMob ids. The slot stays as it was
 * before the network was fitted: the owner's own advertisements, else the placeholder. Nothing here talks to anyone;
 * every call rejects, saying why, and nothing ever calls them while `absent` is set.
 */
export function createAbsentAdNetwork(absent: AdNetworkAbsence): AdNetworkPort {
  const no = (): Promise<never> => Promise.reject(new Error(`no advertising network here (${absent})`))
  return {
    absent,
    requestConsentInfo: (): Promise<AdConsentInfo> => no(),
    showConsentForm: (): Promise<AdConsentInfo> => no(),
    showPrivacyOptionsForm: () => no(),
    initialize: () => no(),
    adaptiveHeight: () => no(),
    showBanner: () => no(),
    hideBanner: () => no(),
    resumeBanner: () => no(),
    removeBanner: () => no(),
    onBanner: (_fn: (e: AdBannerEvent) => void): Cancel => () => undefined,
  }
}
