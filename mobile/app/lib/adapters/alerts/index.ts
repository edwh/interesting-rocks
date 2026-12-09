import type { AlertsPort } from '@rocks/core/ports'
import { isNativePlatform } from '../env'
import type { AdapterEnv } from '../env'
import { createBrowserPosition } from '../position/browser'
import { createBrowserAlerts } from './browser'
import { createPhoneAlerts } from './phone'

/**
 * The alerts port (alerts.md 2): the phone wraps the local plugin; a browser has the while-open mode only, decided by the
 * page's own engine, so the port there holds permissions, the told-places store and the vibration. `available` is true
 * only on the phone. Called with no argument by createServices, so the platform is read from the Capacitor bridge.
 */
export function createAlerts(env: Pick<AdapterEnv, 'native'> = { native: isNativePlatform() }): AlertsPort {
  return env.native ? createPhoneAlerts() : createBrowserAlerts({ position: createBrowserPosition() })
}
