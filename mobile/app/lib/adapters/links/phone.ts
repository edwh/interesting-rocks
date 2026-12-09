import type { AppLog, LinksPort } from '@rocks/core/ports'
import { appleMapsUrl, geoDirectionsUrl, isOpenable } from './urls'

/**
 * The Android WebView client hands any URL that is not the app's own origin to the system as an intent
 * (D-ARCH-08), and `@capacitor/app` has no openUrl, so there is no plugin call here: geo: and mailto: assign the
 * location, https: opens a new window. This is proved on the emulator (EM-LINK-01). Capacitor's iPhone web view does the
 * same (a new window or an outside address goes to the system), but an iPhone has no geo: handler, so directions there
 * open Apple's map address instead (decision I-22; unproved until TestFlight).
 */
export function createPhoneLinks(log: Pick<AppLog, 'warn'>, win: Pick<Window, 'open' | 'location'> = globalThis.window, iphone = false): LinksPort {
  const open = async (url: string): Promise<void> => {
    if (!isOpenable(url)) {
      log.warn('links', 'refused to open an address', { scheme: url.split(':')[0]?.slice(0, 12) ?? '' })
      return
    }
    if (/^https:/i.test(url)) win.open(url, '_blank')
    else win.location.href = url
  }
  return {
    openExternal: open,
    directions: (p) => open(iphone ? appleMapsUrl(p) : geoDirectionsUrl(p)),
  }
}
