export interface IrAlertsPlugin {
  /** Returns the plugin's version, so the app can tell the native side is present and which one it is. */
  ping(): Promise<{ version: string }>
}
