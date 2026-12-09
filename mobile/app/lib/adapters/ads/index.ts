import type { AdsPort, AppLog, Clock, HttpPort, Prefs } from '@rocks/core/ports'
import type { RuntimeConfig } from '@rocks/core/config'
import { createListAds } from './list'

/**
 * The advertisements port. Phone and browser share one implementation (the HTTP port underneath differs), so there is
 * no phone.ts and browser.ts here; the fake is ./fake.ts.
 */
export function createAds(d: { http: HttpPort; prefs: Prefs; clock: Pick<Clock, 'now'>; config: Pick<RuntimeConfig, 'dataUrl'>; log: Pick<AppLog, 'info' | 'warn'> }): AdsPort {
  return createListAds({ http: d.http, prefs: d.prefs, clock: d.clock, log: d.log, dataUrl: () => d.config.dataUrl })
}
