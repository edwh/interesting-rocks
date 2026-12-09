export interface IrDataPlugin {
  /** Returns the plugin's version, so the app can tell the native side is present. */
  ping(): Promise<{ version: string }>
}
