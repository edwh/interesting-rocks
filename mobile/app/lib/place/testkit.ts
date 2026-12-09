// Helpers for the tests of the place card and its neighbours: a services set made of the core's fakes with the few
// ports these screens use, and a Pinia that runs inside an app that provides them. Only tests import this file.
import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import { FakeClock, MemoryPrefs } from '@rocks/core/ports'
import type { AppLog, BuzzKind, LogEntry, Services } from '@rocks/core/ports'
import { SERVICES_KEY } from '~/composables/useServices'

export class FakeLog implements AppLog {
  readonly lines: LogEntry[] = []
  private add(level: LogEntry['level'], tag: string, msg: string, data?: LogEntry['data']): void {
    this.lines.push({ t: 0, level, tag, msg, data })
  }
  debug(tag: string, msg: string, data?: LogEntry['data']): void { this.add('debug', tag, msg, data) }
  info(tag: string, msg: string, data?: LogEntry['data']): void { this.add('info', tag, msg, data) }
  warn(tag: string, msg: string, data?: LogEntry['data']): void { this.add('warn', tag, msg, data) }
  error(tag: string, msg: string, data?: LogEntry['data']): void { this.add('error', tag, msg, data) }
  entries(): readonly LogEntry[] { return this.lines }
  async flush(): Promise<void> {}
}

export class FakeLinks {
  readonly opened: string[] = []
  readonly directions_: { lat: number; lon: number; name: string }[] = []
  /** When set, directions() rejects, as a phone with no maps app does. */
  noMapsApp = false
  async openExternal(url: string): Promise<void> { this.opened.push(url) }
  async directions(p: { lat: number; lon: number; name: string }): Promise<void> {
    if (this.noMapsApp) throw new Error('no maps app')
    this.directions_.push(p)
  }
}

export class FakeHaptics {
  readonly buzzes: BuzzKind[] = []
  buzz(kind: BuzzKind): void { this.buzzes.push(kind) }
  setEnabled(): void {}
}

export interface PlaceKit {
  services: Services
  clock: FakeClock
  links: FakeLinks
  haptics: FakeHaptics
  log: FakeLog
  pinia: Pinia
  /** Everything copied to the clipboard-like port the card uses. */
  copied: string[]
}

/** A day in winter at noon UTC: 9 December 2026. */
export const NOW_MS = Date.UTC(2026, 11, 9, 12, 0, 0)

export function makePlaceKit(extra: Partial<Services> = {}): PlaceKit {
  const clock = new FakeClock({ nowMs: NOW_MS })
  const links = new FakeLinks()
  const haptics = new FakeHaptics()
  const log = new FakeLog()
  const services = { prefs: new MemoryPrefs(), clock, links, haptics, log, ...extra } as unknown as Services
  const pinia = createPinia()
  const app = createApp({})
  app.provide(SERVICES_KEY, services)
  app.use(pinia)
  setActivePinia(pinia)
  return { services, clock, links, haptics, log, pinia, copied: [] }
}
