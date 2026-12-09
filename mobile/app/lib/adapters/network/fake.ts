import type { Cancel, NetStatus, NetworkPort } from '@rocks/core/ports'

/** A scriptable NetworkPort: set(status) tells every listener. */
export class FakeNetwork implements NetworkPort {
  private current: NetStatus
  private listeners = new Set<(s: NetStatus) => void>()
  private failing = false

  constructor(initial: NetStatus = { online: true, type: 'wifi' }) {
    this.current = initial
  }
  async status(): Promise<NetStatus> {
    if (this.failing) throw new Error('FakeNetwork: failure switch is on')
    return this.current
  }
  onChange(cb: (s: NetStatus) => void): Cancel {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  set(s: NetStatus): void {
    this.current = s
    for (const l of [...this.listeners]) l(s)
  }
  /** On: status() rejects. */
  setFailing(on: boolean): void {
    this.failing = on
  }
  get listenerCount(): number {
    return this.listeners.size
  }
}
