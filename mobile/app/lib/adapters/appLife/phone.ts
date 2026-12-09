import type { AppLifePort, Cancel } from '@rocks/core/ports'
import { nativePlatform } from '../env'

interface Handle {
  remove(): Promise<void>
}
interface AppPlugin {
  addListener(event: string, fn: (e: never) => void): Promise<Handle>
  getLaunchUrl(): Promise<{ url: string } | undefined>
  minimizeApp(): Promise<void>
  getInfo(): Promise<{ version: string; build: string }>
}
// {p}, never the plugin as a promise value (architecture.md R10).
let loading: Promise<{ p: AppPlugin }> | null = null
// One import shared by every listener: the app registers several in the same tick.
function load(): Promise<{ p: AppPlugin }> {
  loading ??= import('@capacitor/app').then((m) => ({ p: m.App as unknown as AppPlugin }))
  return loading
}

/** Subscribes and returns a cancel that is safe to call before the native listener has been registered. */
function listen<E>(event: string, fn: (e: E) => void): Cancel {
  let stopped = false
  let handle: Handle | null = null
  void load()
    .then(({ p }) => p.addListener(event, fn as (e: never) => void))
    .then((h) => {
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
}

/** `platform`: the phone the shell runs on (I-22); the Capacitor bridge says it, a test gives it. */
export function createPhoneAppLife(platform: 'android' | 'ios' = nativePlatform() === 'ios' ? 'ios' : 'android'): AppLifePort {
  return {
    onForeground: (cb) => listen<{ isActive: boolean }>('appStateChange', (e) => e.isActive && cb()),
    onBackground: (cb) => listen<{ isActive: boolean }>('appStateChange', (e) => !e.isActive && cb()),
    onBack: (cb) => listen<{ canGoBack: boolean }>('backButton', (e) => cb({ canGoBack: e.canGoBack === true })),
    onUrlOpen: (cb) => listen<{ url: string }>('appUrlOpen', (e) => cb(e.url)),
    async launchUrl(): Promise<string | null> {
      try {
        const { p } = await load()
        return (await p.getLaunchUrl())?.url ?? null
      } catch {
        return null
      }
    },
    async minimize(): Promise<void> {
      try {
        const { p } = await load()
        await p.minimizeApp()
      } catch {
        // nothing to minimise outside the shell
      }
    },
    async info() {
      try {
        const { p } = await load()
        const i = await p.getInfo()
        return { version: i.version, build: Number(i.build) || 0, platform }
      } catch {
        return { version: '0.0.0', build: 0, platform }
      }
    },
  }
}
