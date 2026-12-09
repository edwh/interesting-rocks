// Fakes of the storage ports (architecture AR section 2: one per port, with a failure switch).
export { MemoryFileStore } from './fileStore'

/** navigator.locks with the one call the app makes: held until released, a second request with ifAvailable gets null. */
export class FakeLocks {
  private held = new Set<string>()
  readonly requested: string[] = []
  request(name: string, options: { ifAvailable: boolean }, cb: (lock: object | null) => Promise<unknown> | unknown): Promise<unknown> {
    this.requested.push(name)
    if (this.held.has(name) && options.ifAvailable) return Promise.resolve(cb(null))
    this.held.add(name)
    return Promise.resolve(cb({ name })).finally(() => this.held.delete(name))
  }
}
