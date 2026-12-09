import { inject, ref } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import type { AlertsState } from '~/components/menu/menuRows'

/**
 * What the app's chrome shows of nearby alerts: the state the menu row and the Settings row say, whether the "Exploring"
 * pill is on the map, and what its Stop does. The boot plugin provides it from the alerts store; a component that finds
 * none (a test, a screen drawn on its own) shows alerts as off, so the chrome never needs the alerts store to exist.
 */
export interface AlertsChrome {
  menuState: Readonly<Ref<AlertsState>>
  exploring: Readonly<Ref<boolean>>
  stop(): void
  /** A tap on Locate has finished: the one-time card offering alerts may show (decision I-27). */
  locateUsed?(): void
}

export const ALERTS_CHROME_KEY: InjectionKey<AlertsChrome> = Symbol('rocks.alertsChrome')

const NONE: AlertsChrome = { menuState: ref<AlertsState>('off'), exploring: ref(false), stop: () => undefined }

export function useAlertsChrome(): AlertsChrome {
  return inject(ALERTS_CHROME_KEY, NONE)
}
