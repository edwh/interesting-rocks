import type { Cancel, Fix, PositionError, PositionPermission, PositionPort } from '@rocks/core/ports'

interface Watcher {
  onFix: (f: Fix) => void
  onError: (e: PositionError) => void
}

/**
 * A scriptable PositionPort: emit(fix), fail(code), setPermission(p) and a count of live watchers. Like the real
 * one, only a granted permission delivers fixes; current() answers the last fix emitted.
 */
export class FakePosition implements PositionPort {
  private perm: PositionPermission
  private last: Fix | null = null
  private failing: PositionError | null = null
  private watchers = new Set<Watcher>()
  /** What request() answers; default grants. */
  requestAnswer: PositionPermission = 'granted'
  requested = 0
  /** True plays an iPhone, where the phone's question comes with no message of ours first (I-100). */
  asksPlainly = false

  constructor(permission: PositionPermission = 'granted') {
    this.perm = permission
  }

  async permission(): Promise<PositionPermission> {
    return this.perm
  }
  async request(): Promise<PositionPermission> {
    this.requested++
    this.perm = this.requestAnswer
    return this.perm
  }
  async current(_o: { timeoutMs: number; highAccuracy: boolean }): Promise<Fix> {
    if (this.perm !== 'granted') throw { code: 'denied', detail: 'FakePosition: permission is not granted' } satisfies PositionError
    if (this.failing) throw this.failing
    if (!this.last) throw { code: 'unavailable', detail: 'FakePosition: no fix emitted yet' } satisfies PositionError
    return this.last
  }
  watch(_o: { highAccuracy: boolean }, onFix: (f: Fix) => void, onError: (e: PositionError) => void): Cancel {
    const w: Watcher = { onFix, onError }
    this.watchers.add(w)
    if (this.perm !== 'granted') onError({ code: 'denied', detail: 'FakePosition: permission is not granted' })
    return () => this.watchers.delete(w)
  }

  /** Delivers a fix to every watcher (when granted) and remembers it for current(). */
  emit(fix: Fix): void {
    this.last = fix
    this.failing = null
    if (this.perm !== 'granted') return
    for (const w of [...this.watchers]) w.onFix(fix)
  }
  /** Makes current() reject and tells every watcher, until the next emit. */
  fail(code: PositionError['code'], detail = 'FakePosition: failure switch'): void {
    this.failing = { code, detail }
    for (const w of [...this.watchers]) w.onError(this.failing)
  }
  setPermission(p: PositionPermission): void {
    this.perm = p
  }
  get watcherCount(): number {
    return this.watchers.size
  }
}
