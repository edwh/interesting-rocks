import type { AlertsPort } from '@rocks/core/ports'
import { isIosPlatform, isNativePlatform } from '../env'
import type { AdapterEnv } from '../env'
import { createBrowserPosition } from '../position/browser'
import { createBrowserAlerts } from './browser'
import { createIphoneAlerts, createPhoneAlerts } from './phone'

/**
 * The alerts port (alerts.md 2): the phone wraps the local plugin; a browser has the while-open mode only, decided by the
 * page's own engine, so the port there holds permissions, the told-places store and the vibration. `available` is true
 * only on the phone. An iPhone has no plugin of ours yet (decision I-22): it takes the browser's port with its own
 * position, buzz and settings (ios.ts). Called with no argument by createServices, so the platform is read from the
 * Capacitor bridge; a test gives `native` and `ios`.
 */
export function createAlerts(env: Pick<AdapterEnv, 'native'> & { ios?: boolean } = { native: isNativePlatform() }): AlertsPort {
  if (!env.native) return createBrowserAlerts({ position: createBrowserPosition() })
  return (env.ios ?? isIosPlatform()) ? createIphoneAlerts() : createPhoneAlerts()
}
