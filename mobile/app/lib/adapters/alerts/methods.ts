// The names of the plugin's methods (alerts.md 2.2), one list the adapters and their contract test share.
import type { AlertsPlugin } from '@rocks/core/ports'

export const ALERTS_METHODS = [
  'getCapabilities',
  'checkPermissions',
  'requestPermissions',
  'openSettings',
  'configure',
  'setDataFiles',
  'setMarks',
  'start',
  'stop',
  'getStatus',
  'drainOutbox',
  'ackOutbox',
  'takeTaps',
  'ackTap',
  'loadEngineState',
  'applyStateOps',
  'clearHistory',
  'getDiagnostics',
  'buzz',
  'lastFixMock',
  'addListener',
  'removeAllListeners',
] as const satisfies readonly (keyof AlertsPlugin)[]

/** A rejection the way the plugin makes one: an Error whose `code` is one of alerts.md's rejection codes. */
export function pluginError(code: string, message = code): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

/** The code of a rejected plugin call, or '' when it has none. */
export function codeOf(e: unknown): string {
  const c = (e as { code?: unknown } | null)?.code
  if (typeof c === 'string') return c
  return e instanceof Error && e.message === 'alerts_unavailable' ? 'UNAVAILABLE' : ''
}
