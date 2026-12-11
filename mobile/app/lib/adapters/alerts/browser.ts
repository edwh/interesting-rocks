// The alerts port in a browser (alerts.md 2.3): only the while-open mode exists here, and it is decided by the page's
// own TypeScript engine (lib/alerts/whileOpen.ts), so nothing native is called. What is left is permissions (location,
// through the position port), the told-places store in `localStorage` (key ir.alerts.state.v1, the same shape the
// phone's store has) and the vibration. Values handed over by configure, setDataFiles and setMarks are kept in memory.
import { POLICY, applyOps, fromPersisted, toPersisted } from '@rocks/core/alerts'
import type {
  AlertCapabilities,
  AlertPermissionStatus,
  AlertSettings,
  AlertStatus,
  AlertsPort,
  AlertDataFiles,
  LocationValue,
  MarksUpdate,
  PersistedEngineState,
  PositionPermission,
  PositionPort,
  StateOp,
} from '@rocks/core/ports'
import { pluginError } from './methods'

/** Where the browser keeps the told places and the rate log. */
export const WEB_STATE_KEY = 'ir.alerts.state.v1'

export interface BrowserAlertsDeps {
  position: Pick<PositionPort, 'permission' | 'request'>
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  nav?: Pick<Navigator, 'vibrate'> | { vibrate?: undefined }
  /**
   * The iPhone (decision I-22) runs this same port until Swift of its own exists: the while-open mode only, with the
   * phone's position plugin, a buzz through the haptics plugin and the app's settings page. Omitted: a browser.
   */
  iphone?: {
    vibrate(pattern: number[]): Promise<void>
    openAppSettings(): Promise<void>
  }
}

const OFF: AlertStatus = {
  state: 'off',
  pausedReason: null,
  startedAtMs: null,
  lastFixAtMs: null,
  lastAlertAtMs: null,
  watching: null,
  warnings: [],
  lastExit: null,
  dataVersion: null,
  engineVersion: POLICY.policyVersion,
  // The while-open mode's driving line comes from its session (lib/alerts/whileOpen.ts), not from this status, which is always off.
  quietForSpeed: false,
}

const locationOf = (p: PositionPermission): LocationValue => (p === 'granted' ? 'precise' : p === 'approximate' ? 'approximate' : p === 'denied' ? 'denied' : 'prompt')

export function createBrowserAlerts(d: BrowserAlertsDeps): AlertsPort & {
  /** What the page last handed over, for the page's own use and for tests. */
  handedOver(): { settings: AlertSettings | null; files: AlertDataFiles | null; marks: MarksUpdate | null }
} {
  const store = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined => d.storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage)
  let settings: AlertSettings | null = null
  let files: AlertDataFiles | null = null
  let marks: MarksUpdate | null = null

  const read = (): PersistedEngineState => {
    try {
      const raw = store()?.getItem(WEB_STATE_KEY)
      if (!raw) return { fired: [], alertLog: [] }
      const j = JSON.parse(raw) as Partial<PersistedEngineState>
      return { fired: Array.isArray(j.fired) ? j.fired : [], alertLog: Array.isArray(j.alertLog) ? j.alertLog : [] }
    } catch {
      return { fired: [], alertLog: [] }
    }
  }
  const status = async (): Promise<AlertPermissionStatus> => ({
    notifications: 'unavailable',
    location: locationOf(await d.position.permission()),
    locationServices: null,
    channels: null,
  })

  return {
    available: false,
    handedOver: () => ({ settings, files, marks }),
    async getCapabilities(): Promise<AlertCapabilities> {
      const nav = d.nav ?? (typeof navigator === 'undefined' ? {} : navigator)
      const canBuzz = d.iphone !== undefined || typeof nav.vibrate === 'function'
      return { platform: d.iphone ? 'ios' : 'web', backgroundService: false, nativeNotifications: false, canBuzz, playServices: false, debug: false, pluginVersion: 1, engineVersion: POLICY.policyVersion, sdkInt: null }
    },
    checkPermissions: status,
    async requestPermissions(o): Promise<AlertPermissionStatus> {
      if (o.location) await d.position.request()
      return status()
    },
    async openSettings(): Promise<void> {
      // an iPhone has one settings page for the app, which holds its location permission
      if (d.iphone) return d.iphone.openAppSettings()
      throw pluginError('UNAVAILABLE', 'The phone settings cannot be opened from a browser.')
    },
    async configure(o): Promise<{ stored: true }> {
      settings = o.settings
      return { stored: true }
    },
    async setDataFiles(o): Promise<{ ok: true; records: number; layers: number }> {
      files = o
      return { ok: true, records: 0, layers: 0 }
    },
    async setMarks(o): Promise<{ visited: number; wanted: number; hidden: number }> {
      marks = o
      const r = o.replace
      return { visited: r?.visited?.length ?? 0, wanted: r?.wanted?.length ?? 0, hidden: r?.hidden?.length ?? 0 }
    },
    async start(): Promise<AlertStatus> {
      throw pluginError('UNAVAILABLE', 'Exploring needs the phone app.')
    },
    stop: async () => ({ ...OFF }),
    getStatus: async () => ({ ...OFF }),
    drainOutbox: async () => ({ rows: [], remaining: 0 }),
    ackOutbox: async () => ({ acked: 0 }),
    takeTaps: async () => ({ taps: [] }),
    ackTap: async () => undefined,
    loadEngineState: async () => read(),
    async applyStateOps(o: { ops: StateOp[] }): Promise<void> {
      const s = fromPersisted(read())
      applyOps(s, o.ops)
      store()?.setItem(WEB_STATE_KEY, JSON.stringify(toPersisted(s)))
    },
    async clearHistory(): Promise<void> {
      store()?.removeItem(WEB_STATE_KEY)
    },
    getDiagnostics: async () => ({ entries: [] }),
    // A browser, and the web view on an iPhone, cannot tell a mock position from a real one: unknown, treated as real.
    lastFixMock: async () => ({ mock: null }),
    async buzz(o): Promise<void> {
      if (d.iphone) {
        // Safari has no navigator.vibrate; a failing buzz is never the person's problem
        await d.iphone.vibrate(o.pattern).catch(() => undefined)
        return
      }
      const nav = d.nav ?? (typeof navigator === 'undefined' ? {} : navigator)
      try {
        nav.vibrate?.(o.pattern)
      } catch {
        // a page that may not vibrate (no tap yet) is not an error for the person
      }
    },
    addListener: (async () => ({ remove: async () => undefined })) as AlertsPort['addListener'],
    removeAllListeners: async () => undefined,
  }
}
