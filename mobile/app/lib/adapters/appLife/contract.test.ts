import { describe, expect, it, vi } from 'vitest'
import type { AppLifePort } from '@rocks/core/ports'
import { parseLink } from '@rocks/core/links'
import { createBrowserAppLife } from './browser'
import { FakeAppLife } from './fake'
import { createPhoneAppLife } from './phone'

const native = vi.hoisted(() => ({
  listeners: new Map<string, Set<(e: unknown) => void>>(),
  removed: 0,
  launch: undefined as { url: string } | undefined,
  minimized: 0,
}))
vi.mock('@capacitor/app', async () => {
  const { pluginProxy } = await import('../testing')
  return {
    App: pluginProxy({
      addListener: async (event: string, fn: (e: unknown) => void) => {
        const set = native.listeners.get(event) ?? new Set()
        native.listeners.set(event, set)
        set.add(fn)
        return { remove: async () => void (set.delete(fn), native.removed++) }
      },
      getLaunchUrl: async () => native.launch,
      minimizeApp: async () => void native.minimized++,
      getInfo: async () => ({ version: '0.1.0', build: '10000' }),
    }),
  }
})
const emit = (event: string, e: unknown) => native.listeners.get(event)?.forEach((f) => f(e))

function fakeDoc() {
  const handlers = new Set<() => void>()
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (_t: string, h: () => void) => handlers.add(h),
    removeEventListener: (_t: string, h: () => void) => handlers.delete(h),
  }
  return { doc: doc as unknown as Document, set: (v: DocumentVisibilityState) => { (doc as { visibilityState: string }).visibilityState = v; handlers.forEach((h) => h()) } }
}

const makers: [string, () => { port: AppLifePort; foreground: () => void; background: () => void }][] = [
  ['fake', () => { const f = new FakeAppLife(); return { port: f, foreground: () => f.emitForeground(), background: () => f.emitBackground() } }],
  ['browser', () => { const d = fakeDoc(); return { port: createBrowserAppLife({ version: '0.1.0', build: 1, websiteUrl: 'https://w.test/' }, d.doc), foreground: () => d.set('visible'), background: () => d.set('hidden') } }],
  ['phone', () => ({ port: createPhoneAppLife(), foreground: () => emit('appStateChange', { isActive: true }), background: () => emit('appStateChange', { isActive: false }) })],
]

describe.each(makers)('AppLifePort contract: %s', (_n, make) => {
  it('AU-ADAPT-100 foreground and background callbacks fire for their own change only, and stop after cancel [REQ-03]', async () => {
    const { port, foreground, background } = make()
    const log: string[] = []
    const c1 = port.onForeground(() => log.push('fg'))
    const c2 = port.onBackground(() => log.push('bg'))
    await vi.waitFor(() => {
      foreground()
      expect(log).toContain('fg')
    })
    background()
    expect(log).toContain('bg')
    c1()
    c2()
    await Promise.resolve()
    const n = log.length
    foreground()
    background()
    expect(log).toHaveLength(n)
  })
})

describe('AppLifePort details', () => {
  it('AU-ADAPT-101 the phone passes the back button with canGoBack, and url opens with the link [REQ-03]', async () => {
    const backs: boolean[] = []
    const urls: string[] = []
    createPhoneAppLife().onBack((e) => backs.push(e.canGoBack))
    createPhoneAppLife().onUrlOpen((u) => urls.push(u))
    await vi.waitFor(() => expect(native.listeners.get('backButton')?.size).toBeGreaterThan(0))
    await vi.waitFor(() => expect(native.listeners.get('appUrlOpen')?.size).toBeGreaterThan(0))
    emit('backButton', { canGoBack: true })
    emit('appUrlOpen', { url: 'interestingrocks://place/wells-01' })
    expect(backs).toEqual([true])
    expect(urls).toEqual(['interestingrocks://place/wells-01'])
  })

  it('AU-ADAPT-102 the phone answers the launch link (or null), minimise and the app info [REQ-03]', async () => {
    native.launch = { url: 'interestingrocks://place/a' }
    const p = createPhoneAppLife()
    expect(await p.launchUrl()).toBe('interestingrocks://place/a')
    native.launch = undefined
    expect(await p.launchUrl()).toBeNull()
    await p.minimize()
    expect(native.minimized).toBe(1)
    expect(await p.info()).toEqual({ version: '0.1.0', build: 10000, platform: 'android' })
  })

  it('AU-ADAPT-103 cancelling before the native listener exists still removes it afterwards [REQ-03]', async () => {
    native.removed = 0
    const stop = createPhoneAppLife().onBack(() => undefined)
    stop()
    await vi.waitFor(() => expect(native.removed).toBe(1))
  })

  it('AU-ADAPT-104 the browser never fires Back and reads a place id from the page fragment as the website link [REQ-03]', async () => {
    const b = createBrowserAppLife({ version: '1', build: 1, websiteUrl: 'https://w.test/site/', launchFragment: '#wells-01' }, fakeDoc().doc)
    // the website's map form, which parseLink reads as the place (the website's map is at /map/)
    expect(await b.launchUrl()).toBe('https://w.test/site/map/#wells-01')
    expect(parseLink((await b.launchUrl()) ?? '', { serverUrl: '', build: 'release', websiteUrl: 'https://w.test/site/' })).toEqual({ kind: 'place', id: 'wells-01' })
    expect(b.onBack(() => undefined)).toBeTypeOf('function')
    const router = createBrowserAppLife({ version: '1', build: 1, websiteUrl: 'https://w.test/', launchFragment: '#/settings' }, fakeDoc().doc)
    expect(await router.launchUrl()).toBeNull()
    expect((await b.info()).platform).toBe('web')
  })

  it('AU-ADAPT-106 the browser build can be told the link it was started with (the test seam), which wins over the page fragment [REQ-15]', async () => {
    const link = 'https://rocks.example.test/signin?t=abcdefghijklmnop1234'
    const b = createBrowserAppLife({ version: '1', build: 1, websiteUrl: 'https://w.test/site/', launchFragment: '#wells-01', launchUrl: link }, fakeDoc().doc)
    expect(await b.launchUrl()).toBe(link)
    const none = createBrowserAppLife({ version: '1', build: 1, websiteUrl: 'https://w.test/site/', launchUrl: '' }, fakeDoc().doc)
    expect(await none.launchUrl()).toBeNull()
  })

  it('AU-ADAPT-105 the fake counts minimise calls, delivers back and url events and can be made to fail [REQ-03]', async () => {
    const f = new FakeAppLife()
    const backs: boolean[] = []
    f.onBack((e) => backs.push(e.canGoBack))
    f.emitBack(true)
    await f.minimize()
    expect(backs).toEqual([true])
    expect(f.minimized).toBe(1)
    f.setFailing(true)
    await expect(f.launchUrl()).rejects.toThrow()
  })
})
