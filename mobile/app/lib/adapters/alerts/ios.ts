// The alerts port on an iPhone (decision I-22): there is no Swift of ours yet, so the local `ir-alerts` plugin
// (Kotlin) is not there and exploring with the app closed is not offered. What runs is the browser's port, which the
// page's own engine drives while the app is open (lib/alerts/whileOpen.ts), given the phone's own position plugin (the
// web view's geolocation would ask a second question of its own), a buzz through the haptics plugin, and the app's page
// in Settings for a refused permission. Nothing here imports a Capacitor package: the pieces come in from the factory.
import type { AlertsPort, PositionPort } from '@rocks/core/ports'
import { createBrowserAlerts } from './browser'

export interface IosAlertsDeps {
  position: Pick<PositionPort, 'permission' | 'request'>
  /** One short vibration (Haptics.vibrate; iOS plays its own length). */
  vibrateOnce(): Promise<void>
  /** Waits; injected so tests need no real time. */
  sleep(ms: number): Promise<void>
  /** Opens the app's page in Settings (the system's `app-settings:` address). */
  openAppSettings(): Promise<void>
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
}

/** At most this many pulses of a pattern are played: iOS cannot shorten one, so a long pattern would drone. */
export const MAX_PULSES = 3

/** A vibration pattern [on, off, on, ...] as single pulses, each started after the one before and its pause. */
export async function playPattern(pattern: number[], d: Pick<IosAlertsDeps, 'vibrateOnce' | 'sleep'>): Promise<number> {
  let pulses = 0
  for (let i = 0; i < pattern.length && pulses < MAX_PULSES; i += 2) {
    if (i > 0) await d.sleep((pattern[i - 2] ?? 0) + (pattern[i - 1] ?? 0))
    await d.vibrateOnce()
    pulses++
  }
  return pulses
}

export function createIosAlerts(d: IosAlertsDeps): AlertsPort {
  return createBrowserAlerts({
    position: d.position,
    storage: d.storage,
    iphone: {
      vibrate: async (pattern) => void (await playPattern(pattern, d)),
      openAppSettings: d.openAppSettings,
    },
  })
}
