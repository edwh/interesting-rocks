import { WebPlugin } from '@capacitor/core'
import type { IrDataPlugin } from './definitions'

/** Browser fallback: in a browser the data files are installed by TypeScript, so there is nothing native to call. */
export class IrDataWeb extends WebPlugin implements IrDataPlugin {
  async ping() {
    return { version: 'web' }
  }
}
