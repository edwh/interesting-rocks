import { registerPlugin } from '@capacitor/core'
import type { IrDataPlugin } from './definitions'

export const IrData = registerPlugin<IrDataPlugin>('IrData', {
  web: () => import('./web').then((m) => new m.IrDataWeb()),
})
export * from './definitions'
