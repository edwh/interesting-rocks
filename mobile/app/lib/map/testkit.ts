// Helpers for the map's tests (no test code lives in the code under test). Points buffers are built with the
// shared encoder, so a test uses the same bytes the data build writes.
import { encodePoints } from '@rocks/core/points'
import type { PointRecord } from '@rocks/core/points'
import type { PinFilter } from './protocol'

export type PointSeed = Partial<PointRecord> & { n: number; lat5: number; lon5: number }

/** The bytes of a points file holding the given places (defaults: layer 0, open, tier 1). */
export function buildPoints(seeds: readonly PointSeed[], layerCount = 8): ArrayBuffer {
  const records: PointRecord[] = seeds.map((s) => ({ layer: 0, access: 0, tier: 1, photo: false, approx: null, ...s }))
  const bytes = encodePoints(records, { layerCount, contentHash: '00'.repeat(32) })
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/** The committed fixture points file (v1: 267 places, 18 layers). Tests run with the mobile folder as the working folder. */
export async function fixturePoints(): Promise<ArrayBuffer> {
  const fs = (await import('node:fs')) as unknown as { readFileSync(p: string, enc: 'utf8'): string }
  const hex = fs.readFileSync('../core/fixtures/places/v1/points.hex', 'utf8')
  return Uint8Array.from(hex.split(/\s+/).filter(Boolean).map((h) => parseInt(h, 16))).buffer as ArrayBuffer
}

/** A filter that lets everything through. */
export function openFilter(layerCount = 8, over: Partial<PinFilter> = {}): PinFilter {
  return {
    layers: Array.from({ length: layerCount }, (_, i) => i),
    highlightsOnly: false,
    accessMask: 0b1111,
    hideVisited: false,
    wantedOnly: false,
    visited: new Uint32Array(0),
    wanted: new Uint32Array(0),
    ...over,
  }
}

/** A grid of places: `side` by `side`, `stepLat5` apart, starting at (lat5, lon5), rows numbered from 1. */
export function gridSeeds(side: number, lat5: number, lon5: number, stepLat5: number, over: Partial<PointRecord> = {}): PointSeed[] {
  const out: PointSeed[] = []
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) out.push({ n: r * side + c + 1, lat5: lat5 + r * stepLat5, lon5: lon5 + c * stepLat5, ...over })
  }
  return out
}
