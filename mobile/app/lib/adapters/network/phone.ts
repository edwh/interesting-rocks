import type { Cancel, NetStatus, NetworkPort } from '@rocks/core/ports'

interface NetPlugin {
  getStatus(): Promise<{ connected: boolean; connectionType: string }>
  addListener(event: 'networkStatusChange', fn: (s: { connected: boolean; connectionType: string }) => void): Promise<{ remove(): Promise<void> }>
}
async function load(): Promise<{ p: NetPlugin }> {
  const m = await import('@capacitor/network')
  return { p: m.Network as unknown as NetPlugin }
}

export function toNetStatus(s: { connected: boolean; connectionType: string }): NetStatus {
  const type = s.connectionType
  return {
    online: s.connected === true,
    type: type === 'wifi' || type === 'cellular' || type === 'ethernet' || type === 'none' ? type : 'unknown',
  }
}

/** Network state is a hint, never proof (D-ARCH-09): this reports what the phone says. */
export function createPhoneNetwork(): NetworkPort {
  return {
    async status(): Promise<NetStatus> {
      try {
        const { p } = await load()
        return toNetStatus(await p.getStatus())
      } catch {
        return { online: true, type: 'unknown' }
      }
    },
    onChange(cb): Cancel {
      let stopped = false
      let handle: { remove(): Promise<void> } | null = null
      void load()
        .then(({ p }) => p.addListener('networkStatusChange', (s) => !stopped && cb(toNetStatus(s))))
        .then((h) => {
          // The handle is a plain object with remove(); it is kept inside the closure, not returned from a promise chain of the plugin.
          if (stopped) void h.remove().catch(() => undefined)
          else handle = h
        })
        .catch(() => undefined)
      return () => {
        stopped = true
        const h = handle
        handle = null
        if (h) void h.remove().catch(() => undefined)
      }
    },
  }
}
