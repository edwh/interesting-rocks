import type { AppLifePort, Cancel } from '@rocks/core/ports'

type Info = Awaited<ReturnType<AppLifePort['info']>>

/**
 * A scriptable AppLifePort: emitForeground(), emitBackground(), emitBack(canGoBack), openUrl(u), a launch link and a
 * count of minimize() calls (what the back button does on the map). The failure switch makes launchUrl and info reject.
 */
export class FakeAppLife implements AppLifePort {
  launch: string | null = null
  minimized = 0
  appInfo: Info = { version: '0.1.0', build: 10000, platform: 'web' }
  private failing = false
  private fg = new Set<() => void>()
  private bg = new Set<() => void>()
  private back = new Set<(e: { canGoBack: boolean }) => void>()
  private url = new Set<(u: string) => void>()

  private add<T>(set: Set<T>, cb: T): Cancel {
    set.add(cb)
    return () => set.delete(cb)
  }
  onForeground(cb: () => void): Cancel {
    return this.add(this.fg, cb)
  }
  onBackground(cb: () => void): Cancel {
    return this.add(this.bg, cb)
  }
  onBack(cb: (e: { canGoBack: boolean }) => void): Cancel {
    return this.add(this.back, cb)
  }
  onUrlOpen(cb: (u: string) => void): Cancel {
    return this.add(this.url, cb)
  }
  async launchUrl(): Promise<string | null> {
    if (this.failing) throw new Error('FakeAppLife: failure switch is on')
    return this.launch
  }
  async minimize(): Promise<void> {
    this.minimized++
  }
  async info(): Promise<Info> {
    if (this.failing) throw new Error('FakeAppLife: failure switch is on')
    return this.appInfo
  }

  emitForeground(): void {
    for (const f of [...this.fg]) f()
  }
  emitBackground(): void {
    for (const f of [...this.bg]) f()
  }
  emitBack(canGoBack = false): void {
    for (const f of [...this.back]) f({ canGoBack })
  }
  openUrl(u: string): void {
    for (const f of [...this.url]) f(u)
  }
  setFailing(on: boolean): void {
    this.failing = on
  }
  get backListeners(): number {
    return this.back.size
  }
}
