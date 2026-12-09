// The names of the places drawn as DOM markers, for their `title` and `aria-label` (architecture.md 9.1, 9.3): the
// points file holds no names, so the places store is asked for the rows in view and the answers are kept (LRU, 2000).

export class LabelCache {
  static readonly DEFAULT_LIMIT = 2000
  private readonly names = new Map<number, string>()
  private readonly inFlight = new Map<number, Promise<void>>()

  constructor(
    private readonly namesFor: (rows: number[]) => Promise<Map<number, string>>,
    private readonly limit = LabelCache.DEFAULT_LIMIT,
    private readonly onError?: (e: unknown) => void,
  ) {}

  get size(): number {
    return this.names.size
  }

  /** The name if held (and then the most recently used), else undefined. */
  get(row: number): string | undefined {
    const n = this.names.get(row)
    if (n !== undefined) {
      this.names.delete(row)
      this.names.set(row, n)
    }
    return n
  }

  /** Loads the names not held. Resolves with the rows that got a name from this call, or nothing if the store failed. */
  async ensure(rows: readonly number[]): Promise<number[]> {
    const missing: number[] = []
    const waiting: Promise<void>[] = []
    for (const r of new Set(rows)) {
      if (this.names.has(r)) continue
      const f = this.inFlight.get(r)
      if (f) waiting.push(f)
      else missing.push(r)
    }
    const loaded: number[] = []
    if (missing.length > 0) {
      const job = this.namesFor(missing).then(
        (found) => {
          for (const r of missing) {
            const n = found.get(r)
            if (n === undefined) continue
            this.names.set(r, n)
            loaded.push(r)
          }
          while (this.names.size > this.limit) this.names.delete(this.names.keys().next().value as number)
        },
        (e) => this.onError?.(e),
      )
      for (const r of missing) this.inFlight.set(r, job)
      waiting.push(job)
      void job.finally(() => {
        for (const r of missing) this.inFlight.delete(r)
      })
    }
    await Promise.all(waiting)
    return loaded
  }

  clear(): void {
    this.names.clear()
  }
}
