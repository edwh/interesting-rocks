// The photo files in memory, with a failure switch (D-ARCH-04). Kept across a "restart" by handing the same object to the
// next outbox, as the phone's own storage is.
import type { PhotoData, PhotoFilesPort } from '@rocks/core/ports'

export class MemoryPhotoFiles implements PhotoFilesPort {
  private readonly map = new Map<string, PhotoData>()
  private failing = false

  async write(name: string, data: PhotoData): Promise<void> {
    this.check()
    this.map.set(name, data)
  }
  async read(name: string): Promise<PhotoData | null> {
    this.check()
    return this.map.get(name) ?? null
  }
  async remove(name: string): Promise<void> {
    this.check()
    this.map.delete(name)
  }

  async list(): Promise<string[]> {
    this.check()
    return [...this.map.keys()]
  }
  /** Names present, sorted, for tests. */
  names(): string[] {
    return [...this.map.keys()].sort()
  }
  /** On: every call rejects. */
  setFailing(on: boolean): void {
    this.failing = on
  }
  private check(): void {
    if (this.failing) throw new Error('MemoryPhotoFiles: failure switch is on')
  }
}
