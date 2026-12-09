import type { AdsPort, AdsRefresh } from '@rocks/core/ports'
import type { Ad, KeptAdList } from '@rocks/core/ads'

/**
 * A scriptable AdsPort. `publish(ads)` is what the data address would answer next; `unpublish()` makes it answer 404;
 * `failNext(reason)` makes the next fetch fail and keep what is kept; `setFailing(true)` makes every call fail.
 * Every fetch is counted in `fetches`.
 */
export class FakeAds implements AdsPort {
  fetches = 0
  private stored: KeptAdList | null = null
  private published: Ad[] | null = null
  private failures: string[] = []
  private failing = false
  private configured = true
  private tried: number | null = null

  constructor(private readonly now: () => number = () => 0) {}

  /** The kept list as if an earlier run fetched it. */
  keep(list: KeptAdList | null): this {
    this.stored = list
    return this
  }
  publish(ads: Ad[]): this {
    this.published = ads
    return this
  }
  unpublish(): this {
    this.published = null
    return this
  }
  failNext(reason = 'unreachable'): this {
    this.failures.push(reason)
    return this
  }
  setFailing(on: boolean): this {
    this.failing = on
    return this
  }
  /** Off: as if no data address were set. */
  setConfigured(on: boolean): this {
    this.configured = on
    return this
  }

  async kept(): Promise<KeptAdList | null> {
    return this.failing ? null : this.stored
  }

  async lastFetchAt(): Promise<number | null> {
    return this.tried
  }

  async refresh(): Promise<AdsRefresh> {
    if (!this.configured) return { kind: 'not_configured' }
    this.fetches++
    this.tried = this.now()
    const fail = this.failures.shift()
    if (fail !== undefined) return { kind: 'failed', reason: fail }
    if (this.failing) return { kind: 'failed', reason: 'failure switch' }
    if (this.published === null) {
      this.stored = null
      return { kind: 'none' }
    }
    this.stored = { ads: [...this.published], fetchedAt: this.now() }
    return { kind: 'updated', list: this.stored, dropped: 0 }
  }
}
