// In-memory fakes for the ports that can be pure TypeScript. Each has a failure switch (D-ARCH-04).
// No Date, setTimeout or other platform name appears here: time moves only when a test says so.

import type { Cancel, Clock } from './clock'
import type { FilesPort } from './device'
import type { Prefs, SecureStore } from './prefs'

interface Timer {
  id: number
  due: number
  /** Present for a repeating timer. */
  every?: number
  fn: () => void
}

export class FakeClock implements Clock {
  private nowMs: number
  private mono: number
  private offsetMin = 0
  private failing = false
  private seq = 0
  private timers: Timer[] = []

  constructor(o: { nowMs?: number; monotonicMs?: number } = {}) {
    this.nowMs = o.nowMs ?? 0
    this.mono = o.monotonicMs ?? 0
  }

  now(): number {
    return this.nowMs
  }
  monotonic(): number {
    return this.mono
  }
  offsetMinutes(_atMs: number): number {
    return this.offsetMin
  }

  after(ms: number, fn: () => void): Cancel {
    return this.schedule(ms, undefined, fn)
  }
  every(ms: number, fn: () => void): Cancel {
    return this.schedule(ms, ms, fn)
  }

  private schedule(ms: number, every: number | undefined, fn: () => void): Cancel {
    if (this.failing) throw new Error('FakeClock: failure switch is on')
    const t: Timer = { id: ++this.seq, due: this.nowMs + Math.max(0, ms), every, fn }
    this.timers.push(t)
    return () => {
      this.timers = this.timers.filter((x) => x.id !== t.id)
    }
  }

  /** Moves time forward and runs every timer that falls due, in due order (ties in creation order). */
  advance(ms: number): void {
    const target = this.nowMs + ms
    for (;;) {
      let next: Timer | undefined
      for (const t of this.timers) {
        if (t.due <= target && (!next || t.due < next.due || (t.due === next.due && t.id < next.id))) next = t
      }
      if (!next) break
      this.mono += next.due - this.nowMs
      this.nowMs = next.due
      if (next.every !== undefined) next.due += Math.max(1, next.every)
      else this.timers = this.timers.filter((x) => x.id !== next!.id)
      next.fn()
    }
    this.mono += target - this.nowMs
    this.nowMs = target
  }

  /** Number of timers waiting. */
  pending(): number {
    return this.timers.length
  }
  setOffset(minutes: number): void {
    this.offsetMin = minutes
  }
  /** On: after and every throw when called. */
  setFailing(on: boolean): void {
    this.failing = on
  }
}

export class MemoryPrefs implements Prefs {
  private readonly map = new Map<string, string>()
  private failing = false

  async get<T>(key: string, fallback: T): Promise<T> {
    if (this.failing) return fallback
    const raw = this.map.get(key)
    if (raw === undefined) return fallback
    try {
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }
  async set(key: string, value: unknown): Promise<void> {
    this.check(key)
    this.map.set(key, JSON.stringify(value))
  }
  async remove(key: string): Promise<void> {
    this.check(key)
    this.map.delete(key)
  }

  /** Test helper: store text exactly as given, for example corrupt JSON. */
  putRaw(key: string, text: string): void {
    this.map.set(key, text)
  }
  keys(): string[] {
    return [...this.map.keys()]
  }
  /** On: reads return the fallback and writes reject. */
  setFailing(on: boolean): void {
    this.failing = on
  }

  private check(key: string): void {
    if (!key.startsWith('ir.')) throw new Error(`Prefs: key "${key}" must start with "ir."`)
    if (this.failing) throw new Error('MemoryPrefs: failure switch is on')
  }
}

export class MemorySecureStore implements SecureStore {
  private readonly map = new Map<string, string>()
  private failing = false
  private failGets = 0

  async get(key: string): Promise<string | null> {
    if (this.failing) return null
    if (this.failGets > 0) {
      this.failGets--
      return null
    }
    return this.map.get(key) ?? null
  }
  async set(key: string, value: string): Promise<void> {
    if (this.failing) throw new Error('MemorySecureStore: failure switch is on')
    this.map.set(key, value)
  }
  async remove(key: string): Promise<void> {
    if (this.failing) throw new Error('MemorySecureStore: failure switch is on')
    this.map.delete(key)
  }

  /** The next get answers null even for a key that exists: the keystore was unreadable. */
  failNextGet(count = 1): void {
    this.failGets = count
  }
  /** On: reads answer null and writes reject. */
  setFailing(on: boolean): void {
    this.failing = on
  }
}

export class MemoryFiles implements FilesPort {
  private readonly map = new Map<string, string>()
  private failing = false
  /** What exportFile answers. */
  exportResult: 'shared' | 'saved' | 'cancelled' = 'shared'
  readonly exported: { fileName: string; mime: string; text: string }[] = []

  async writeText(path: string, text: string, o?: { append?: boolean }): Promise<void> {
    this.check()
    this.map.set(path, o?.append ? (this.map.get(path) ?? '') + text : text)
  }
  async readText(path: string): Promise<string | null> {
    this.check()
    return this.map.get(path) ?? null
  }
  async remove(path: string): Promise<void> {
    this.check()
    this.map.delete(path)
  }
  async exportFile(o: { fileName: string; mime: string; text: string }): Promise<'shared' | 'saved' | 'cancelled'> {
    this.check()
    this.exported.push(o)
    return this.exportResult
  }

  /** Paths present, for tests. */
  paths(): string[] {
    return [...this.map.keys()].sort()
  }
  /** On: every call rejects. */
  setFailing(on: boolean): void {
    this.failing = on
  }
  private check(): void {
    if (this.failing) throw new Error('MemoryFiles: failure switch is on')
  }
}
