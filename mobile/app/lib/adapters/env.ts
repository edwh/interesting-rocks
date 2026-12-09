import type { RuntimeConfig } from '@rocks/core/config'
import type { Clock } from '@rocks/core/ports'

/**
 * What an adapter factory needs to know. `native` is Capacitor.isNativePlatform() read once (never getPlatform:
 * architecture.md section 2), so a factory can be tested for both worlds by passing either value.
 */
export interface AdapterEnv {
  native: boolean
  config: RuntimeConfig
  clock: Clock
}

/**
 * True inside the Capacitor shell. Read from the global the native bridge installs, so that no module outside
 * adapters/<name>/phone.ts imports a Capacitor package (architecture.md R3).
 */
export function isNativePlatform(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  try {
    return cap?.isNativePlatform?.() === true
  } catch {
    return false
  }
}

/**
 * Which phone the shell runs on: 'ios' or 'android', and 'web' outside the shell. Factories still branch on `native`
 * first (architecture.md section 2); only the adapters with an iPhone path of their own ask this as well (decision
 * I-22: storage, alerts, links, heading and the platform the app reports), each taking it as an optional `ios` in its
 * env so that a test can fake the platform.
 */
export function nativePlatform(): 'android' | 'ios' | 'web' {
  if (!isNativePlatform()) return 'web'
  const cap = (globalThis as { Capacitor?: { getPlatform?: () => string } }).Capacitor
  try {
    return cap?.getPlatform?.() === 'ios' ? 'ios' : 'android'
  } catch {
    return 'android'
  }
}

/** True inside the shell on an iPhone. */
export const isIosPlatform = (): boolean => nativePlatform() === 'ios'

/** A promise that rejects after `ms` of the injected clock, and a way to stop it (the aborted native call may never answer). */
export function timeoutAfter(clock: Clock, ms: number, make: () => Error): { promise: Promise<never>; cancel: () => void } {
  let cancel: () => void = () => undefined
  const promise = new Promise<never>((_resolve, reject) => {
    cancel = clock.after(ms, () => reject(make()))
  })
  // The loser of a race must not become an unhandled rejection.
  promise.catch(() => undefined)
  return { promise, cancel }
}
