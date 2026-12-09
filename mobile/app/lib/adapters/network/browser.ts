import type { Cancel, NetStatus, NetworkPort } from '@rocks/core/ports'

/** navigator.onLine with the `online` and `offline` events; the connection type is unknown in a browser. */
export function createBrowserNetwork(
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> & { navigator?: { onLine?: boolean } } = globalThis.window,
): NetworkPort {
  const read = (): NetStatus => ({ online: win?.navigator?.onLine !== false, type: 'unknown' })
  return {
    async status(): Promise<NetStatus> {
      return read()
    },
    onChange(cb): Cancel {
      if (!win || typeof win.addEventListener !== 'function') return () => undefined
      const handler = (): void => cb(read())
      win.addEventListener('online', handler)
      win.addEventListener('offline', handler)
      return () => {
        win.removeEventListener('online', handler)
        win.removeEventListener('offline', handler)
      }
    },
  }
}
