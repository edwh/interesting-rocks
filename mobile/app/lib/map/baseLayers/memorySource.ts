// The overview file held in memory (data.md 12.3, architecture.md 9.5): pmtiles reads slices from an ArrayBuffer,
// never by HTTP Range against the app's own origin, whose local server answers a Range request from byte 0.
import type { RangeResponse, Source } from 'pmtiles'

export class MemorySource implements Source {
  constructor(
    private readonly buf: ArrayBuffer,
    private readonly key = 'overview',
  ) {}

  getKey(): string {
    return this.key
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    return { data: this.buf.slice(offset, offset + length) }
  }
}

export type HeaderCheck = { ok: true; minZoom: number; maxZoom: number } | { ok: false; reason: string }

/**
 * The rules of scripts/app/basemap/check.mjs on the 127-byte PMTiles v3 header of the bytes just loaded: the magic,
 * version 3, vector tiles, and zoom 0 to 9.
 */
export function checkOverviewHeader(buf: ArrayBuffer): HeaderCheck {
  if (buf.byteLength < 127) return { ok: false, reason: `the file is shorter than a header (${buf.byteLength} bytes)` }
  const b = new Uint8Array(buf, 0, 127)
  const magic = String.fromCharCode(...b.subarray(0, 7))
  if (magic !== 'PMTiles') return { ok: false, reason: 'not a PMTiles file' }
  if (b[7] !== 3) return { ok: false, reason: `PMTiles version ${b[7]}, not 3` }
  if (b[99] !== 1) return { ok: false, reason: `tile type ${b[99]}, not 1 (vector tiles)` }
  const minZoom = b[100] as number
  const maxZoom = b[101] as number
  if (minZoom !== 0 || maxZoom !== 9) return { ok: false, reason: `zoom ${minZoom} to ${maxZoom}, not 0 to 9` }
  return { ok: true, minZoom, maxZoom }
}
