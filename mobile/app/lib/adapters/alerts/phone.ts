// The alerts port on the phone: a thin wrapper over the local `ir-alerts` plugin (alerts.md 2.2). Nothing is decided
// here. The plugin object is a Capacitor proxy that answers `then` with a function, so it is never returned from a
// promise: it is held inside an object ({ p }), as the haptics adapter does. The plugin is loaded when first used, so
// the browser build never pulls it in.
import type { AlertsPlugin, AlertsPort, ListenerHandle } from '@rocks/core/ports'
import { createPhonePosition } from '../position/phone'
import { createIosAlerts } from './ios'

type PluginEvent = 'statusChanged' | 'outboxChanged' | 'notificationTapped' | 'alertShown'

let loading: Promise<{ p: AlertsPlugin }> | null = null
function load(): Promise<{ p: AlertsPlugin }> {
  loading ??= import('ir-alerts').then((m) => ({ p: m.IrAlerts as unknown as AlertsPlugin }))
  return loading
}

/**
 * The iPhone's alerts port (ios.ts) with the real plugins: the position plugin, Haptics for the buzz, and the app's
 * Settings page through the system's `app-settings:` address (the shell hands any address that is not the app's own
 * to the system, as for mailto:).
 */
export function createIphoneAlerts(): AlertsPort {
  return createIosAlerts({
    position: createPhonePosition(),
    vibrateOnce: async () => {
      const { Haptics } = await import('@capacitor/haptics')
      await Haptics.vibrate({ duration: 300 })
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    openAppSettings: async () => {
      globalThis.location.href = 'app-settings:'
    },
  })
}

/** What the wrapper needs of the plugin, so a test can give its own (the real one loads only on a phone). */
export type PluginLoader = () => Promise<{ p: AlertsPlugin }>

export function createPhoneAlerts(loader: PluginLoader = load): AlertsPort {
  /** One method: load the plugin, call it, hand the answer back. A plugin proxy is never the answer. */
  const call = <K extends Exclude<keyof AlertsPlugin, 'addListener' | 'removeAllListeners'>>(name: K) =>
    (async (options?: unknown) => {
      const { p } = await loader()
      const fn = p[name] as unknown as (o?: unknown) => Promise<unknown>
      return options === undefined ? fn.call(p) : fn.call(p, options)
    }) as AlertsPlugin[K]

  const addListener = (async (event: PluginEvent, fn: (e: never) => void): Promise<ListenerHandle> => {
    const { p } = await loader()
    const handle = await (p.addListener as unknown as (e: PluginEvent, f: (e: never) => void) => Promise<ListenerHandle>)(event, fn)
    // Only `remove` is kept: the handle the plugin gives back is its own object, and a promise must resolve to a plain one.
    return { remove: () => handle.remove() }
  }) as AlertsPlugin['addListener']

  return {
    available: true,
    getCapabilities: call('getCapabilities'),
    checkPermissions: call('checkPermissions'),
    requestPermissions: call('requestPermissions'),
    openSettings: call('openSettings'),
    configure: call('configure'),
    setDataFiles: call('setDataFiles'),
    setMarks: call('setMarks'),
    start: call('start'),
    stop: call('stop'),
    getStatus: call('getStatus'),
    drainOutbox: call('drainOutbox'),
    ackOutbox: call('ackOutbox'),
    takeTaps: call('takeTaps'),
    ackTap: call('ackTap'),
    loadEngineState: call('loadEngineState'),
    applyStateOps: call('applyStateOps'),
    clearHistory: call('clearHistory'),
    getDiagnostics: call('getDiagnostics'),
    buzz: call('buzz'),
    lastFixMock: call('lastFixMock'),
    addListener,
    async removeAllListeners(): Promise<void> {
      const { p } = await loader()
      await p.removeAllListeners()
    },
  }
}
