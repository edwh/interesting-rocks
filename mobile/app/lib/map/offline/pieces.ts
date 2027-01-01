// The offline map's files. Each of its two archives is cut into pieces of about 1 MB (scripts/app/basemap/build-offline.py
// split), and a piece is fetched whole, by an ordinary fetch, when something in it is first drawn. So neither phone's
// local web server has to answer byte ranges, and only what is looked at is ever in memory.
import type { RangeResponse, Source } from 'pmtiles'

export interface ArchiveInfo {
  bytes: number
  pieces: number
  sha256: string
}

export interface MapInfo {
  version: string
  pieceBytes: number
  base: ArchiveInfo
  detail: ArchiveInfo
}

/** How many pieces of one archive are kept: a screen and what is round it touch two or three. */
export const KEPT_PIECES = 10

export function pieceName(archive: string, n: number): string {
  return `${archive}-${String(n).padStart(3, '0')}.mappart`
}

/** What is wrong with map.json, in words, or null. */
export function infoProblem(info: unknown): string | null {
  const i = info as Partial<MapInfo> | null
  if (typeof i !== 'object' || i === null) return 'map.json is not an object'
  if (!Number.isInteger(i.pieceBytes) || (i.pieceBytes as number) < 1024) return 'map.json has no piece size'
  for (const key of ['base', 'detail'] as const) {
    const a = i[key]
    if (!a || !Number.isInteger(a.bytes) || a.pieces !== Math.ceil(a.bytes / (i.pieceBytes as number))) return `map.json does not describe ${key}`
  }
  return null
}

export class PieceSource implements Source {
  private readonly kept = new Map<number, Promise<ArrayBuffer>>()

  constructor(
    private readonly archive: string,
    private readonly size: number,
    private readonly pieceBytes: number,
    private readonly load: (name: string) => Promise<ArrayBuffer>,
  ) {}

  getKey(): string {
    return `offline-${this.archive}`
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const end = Math.min(offset + length, this.size)
    const first = Math.floor(offset / this.pieceBytes)
    const last = Math.floor((end - 1) / this.pieceBytes)
    const out = new Uint8Array(Math.max(0, end - offset))
    const wanted: Promise<void>[] = []
    for (let n = first; n <= last; n++) {
      const start = n * this.pieceBytes
      wanted.push(
        this.piece(n).then((buf) => {
          const from = Math.max(offset, start)
          const to = Math.min(end, start + buf.byteLength)
          if (to < Math.min(end, start + this.pieceBytes)) throw new Error(`${pieceName(this.archive, n)} is ${buf.byteLength} bytes, too short`)
          out.set(new Uint8Array(buf, from - start, to - from), from - offset)
        }),
      )
    }
    await Promise.all(wanted)
    return { data: out.buffer }
  }

  private piece(n: number): Promise<ArrayBuffer> {
    const had = this.kept.get(n)
    if (had !== undefined) {
      // Last used, last to go.
      this.kept.delete(n)
      this.kept.set(n, had)
      return had
    }
    const asked = this.load(pieceName(this.archive, n))
    this.kept.set(n, asked)
    // A failed read is forgotten, so the next tile tries again.
    asked.catch(() => {
      if (this.kept.get(n) === asked) this.kept.delete(n)
    })
    if (this.kept.size > KEPT_PIECES) this.kept.delete(this.kept.keys().next().value as number)
    return asked
  }
}
