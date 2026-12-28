import { WebPlugin } from '@capacitor/core'
import { POLICY, applyOps, emptyState, fromPersisted, toPersisted } from '@rocks/core/alerts'
import type {
  AlertSettings,
  AlertStatus,
  Capabilities,
  DataFiles,
  DataFilesResult,
  DiagnosticEntry,
  IrAlertsPlugin,
  LocationValue,
  MarksUpdate,
  NotificationTap,
  OutboxRow,
  PermissionStatus,
  PersistedEngineState,
  SettingsTarget,
  StateOp,
} from './definitions'

/** Where the browser keeps the told places and the rate log (alerts.md 2.3). */
export const WEB_STATE_KEY = 'ir.alerts.state.v1'

/**
 * Browser fallback: alerts while the app is open are decided in TypeScript by the page's own data layer, so nothing
 * native exists to call. The few methods that mean something here keep their values in memory or in `localStorage`.
 */
export class IrAlertsWeb extends WebPlugin implements IrAlertsPlugin {
  private settings: AlertSettings | null = null
  private marks: MarksUpdate | null = null
  private files: DataFiles | null = null

  async getCapabilities(): Promise<Capabilities> {
    return {
      platform: 'web',
      backgroundService: false,
      nativeNotifications: false,
      canBuzz: typeof navigator !== 'undefined' && 'vibrate' in navigator,
      playServices: false,
      debug: false,
      pluginVersion: 1,
      engineVersion: POLICY.policyVersion,
      sdkInt: null,
    }
  }

  async checkPermissions(): Promise<PermissionStatus> {
    return this.permissionStatus()
  }

  async requestPermissions(options: { notifications?: boolean; location?: boolean }): Promise<PermissionStatus> {
    if (options.location && typeof navigator !== 'undefined' && navigator.geolocation) {
      // One position request only to make the browser ask; the answer is read back through the Permissions API.
      await new Promise<void>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve(),
          () => resolve(),
          { timeout: 10000 },
        )
      })
    }
    return this.permissionStatus()
  }

  async openSettings(_options: { target: SettingsTarget }): Promise<void> {
    throw this.unavailable('The phone settings cannot be opened from a browser.')
  }

  async configure(options: { settings: AlertSettings; disclosureVersion: number; userAgent: string; canMarkVisited: boolean }): Promise<{ stored: true }> {
    this.settings = options.settings
    return { stored: true }
  }

  async setDataFiles(options: DataFiles): Promise<DataFilesResult> {
    this.files = options
    return { ok: true, records: 0, layers: 0 }
  }

  async setMarks(options: MarksUpdate): Promise<{ visited: number; wanted: number; hidden: number }> {
    this.marks = options
    const r = options.replace
    return { visited: r?.visited?.length ?? 0, wanted: r?.wanted?.length ?? 0, hidden: r?.hidden?.length ?? 0 }
  }

  async start(): Promise<AlertStatus> {
    throw this.unavailable('Exploring needs the phone app.')
  }

  async stop(): Promise<AlertStatus> {
    return this.offStatus()
  }

  async getStatus(): Promise<AlertStatus> {
    return this.offStatus()
  }

  async drainOutbox(_options?: { limit?: number }): Promise<{ rows: OutboxRow[]; remaining: number }> {
    return { rows: [], remaining: 0 }
  }

  async ackOutbox(options: { ids: string[] }): Promise<{ acked: number }> {
    void options
    return { acked: 0 }
  }

  async takeTaps(): Promise<{ taps: NotificationTap[] }> {
    return { taps: [] }
  }

  async ackTap(_options: { tapId: string }): Promise<void> {}

  async loadEngineState(): Promise<PersistedEngineState> {
    return this.readState()
  }

  async applyStateOps(options: { ops: StateOp[] }): Promise<void> {
    const state = fromPersisted(this.readState())
    applyOps(state, options.ops)
    this.writeState(toPersisted(state))
  }

  async clearHistory(): Promise<void> {
    this.writeState(toPersisted(emptyState()))
  }

  async getDiagnostics(): Promise<{ entries: DiagnosticEntry[] }> {
    return { entries: [] }
  }

  async buzz(options: { pattern: number[] }): Promise<void> {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(options.pattern)
  }

  /** A browser cannot tell a mock position from a real one: unknown, which the app treats as real. */
  async lastFixMock(): Promise<{ mock: boolean | null }> {
    return { mock: null }
  }

  /** What the page last gave `configure`, `setDataFiles` and `setMarks`: kept so a test can see the plugin was told. */
  heldForTests(): { settings: AlertSettings | null; files: DataFiles | null; marks: MarksUpdate | null } {
    return { settings: this.settings, files: this.files, marks: this.marks }
  }

  private offStatus(): AlertStatus {
    return {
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
      quietForSpeed: false,
    }
  }

  private async permissionStatus(): Promise<PermissionStatus> {
    return { notifications: 'unavailable', location: await this.locationValue(), locationServices: null, channels: null }
  }

  /** A browser cannot tell a precise position from an approximate one, so granted counts as precise. */
  private async locationValue(): Promise<LocationValue> {
    try {
      const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined
      if (!perms) return 'prompt'
      const r = await perms.query({ name: 'geolocation' })
      return r.state === 'granted' ? 'precise' : r.state === 'denied' ? 'denied' : 'prompt'
    } catch {
      return 'prompt'
    }
  }

  private readState(): PersistedEngineState {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(WEB_STATE_KEY) : null
      if (raw) {
        const p = JSON.parse(raw) as Partial<PersistedEngineState>
        if (Array.isArray(p.fired) && Array.isArray(p.alertLog)) return { fired: p.fired, alertLog: p.alertLog }
      }
    } catch {
      // A damaged value is treated as no history.
    }
    return { fired: [], alertLog: [] }
  }

  private writeState(p: PersistedEngineState): void {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WEB_STATE_KEY, JSON.stringify(p))
  }

  /** No compass from here in a browser: the page reads `deviceorientationabsolute` itself. */
  async startCompass(): Promise<{ available: boolean }> {
    return { available: false }
  }

  async stopCompass(): Promise<void> {}
}
