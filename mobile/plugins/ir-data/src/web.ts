import { WebPlugin } from '@capacitor/core'
import type { ActiveState, IrDataPaths, IrDataPlugin } from './definitions'

/**
 * Browser fallback. In a browser the data files are installed by the app's WebInstaller (TypeScript, IndexedDB),
 * never through this plugin, so only the harmless questions are answered and every file step is unavailable.
 */
export class IrDataWeb extends WebPlugin implements IrDataPlugin {
  async ping() {
    return { version: 'web' }
  }

  async network() {
    const connected = typeof navigator === 'undefined' ? true : navigator.onLine !== false
    return { connected, metered: false }
  }

  async freeSpace() {
    return { bytes: Number.POSITIVE_INFINITY }
  }

  async fetchManifest(_options: { url: string }): Promise<{ status: number; text: string }> {
    throw this.unavailable('ir-data: the browser build fetches the manifest itself')
  }

  async readActive(): Promise<{ active: ActiveState | null }> {
    return { active: null }
  }

  async stage(): Promise<void> {
    throw this.unavailable('ir-data: the browser build installs with WebInstaller')
  }

  async promote(): Promise<void> {
    throw this.unavailable('ir-data: the browser build installs with WebInstaller')
  }

  async writeActive(): Promise<void> {
    throw this.unavailable('ir-data: the browser build installs with WebInstaller')
  }

  async cleanup(): Promise<{ removed: string[] }> {
    return { removed: [] }
  }

  async cancel(): Promise<void> {}

  async pointsPath(): Promise<{ path: string }> {
    throw this.unavailable('ir-data: the browser build keeps the points file in IndexedDB')
  }

  async paths(): Promise<IrDataPaths> {
    return { dataDir: '', databasesDir: '' }
  }
}
