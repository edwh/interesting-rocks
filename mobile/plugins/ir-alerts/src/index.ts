import { registerPlugin } from '@capacitor/core'
import type { IrAlertsPlugin } from './definitions'

export const IrAlerts = registerPlugin<IrAlertsPlugin>('IrAlerts', {
  web: () => import('./web').then((m) => new m.IrAlertsWeb()),
})
export * from './definitions'
