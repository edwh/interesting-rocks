import type { AlertsPort, AlertsPlugin } from '@rocks/core/ports'

/**
 * Milestone 1 has no alerts: the port exists so that Services is complete and the screens can ask `available`.
 * Every method rejects with `alerts_unavailable`; listeners are accepted and never fire. Milestone 2 replaces this
 * with the phone adapter that wraps the local plugin (architecture.md D-ARCH-12) and the web engine.
 */
export function createAlerts(): AlertsPort {
  const unavailable = (): Promise<never> => Promise.reject(new Error('alerts_unavailable'))
  const methods: Record<keyof AlertsPlugin, unknown> = {
    getCapabilities: unavailable,
    checkPermissions: unavailable,
    requestPermissions: unavailable,
    openSettings: unavailable,
    configure: unavailable,
    setDataFiles: unavailable,
    setMarks: unavailable,
    start: unavailable,
    stop: unavailable,
    getStatus: unavailable,
    drainOutbox: unavailable,
    ackOutbox: unavailable,
    takeTaps: unavailable,
    ackTap: unavailable,
    loadEngineState: unavailable,
    applyStateOps: unavailable,
    clearHistory: unavailable,
    getDiagnostics: unavailable,
    buzz: unavailable,
    addListener: async () => ({ remove: async () => undefined }),
    removeAllListeners: async () => undefined,
  }
  return { available: false, ...methods } as unknown as AlertsPort
}
