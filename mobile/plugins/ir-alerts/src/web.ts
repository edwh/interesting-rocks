import { WebPlugin } from '@capacitor/core'
import type { IrAlertsPlugin } from './definitions'

/** Browser fallback: alerts while the app is open are decided in TypeScript, so there is nothing native to call. */
export class IrAlertsWeb extends WebPlugin implements IrAlertsPlugin {
  async ping() {
    return { version: 'web' }
  }
}
