import { describe, expect, it } from 'vitest'
import type { Fix } from '@rocks/core/ports'
import { MemoryPlaces, place } from '../list/fixtures'
import { nearestPlaceNamer, RENEW_AFTER_M } from './nearestPlace'

const fix = (lat: number, lon: number): Fix => ({ lat, lon, accuracyM: 5, atMs: 0 })
const flush = () => new Promise((r) => setTimeout(r, 0))
const A = place({ id: 'a', name: 'A', layer: 0, lat5: 5405000, lon5: -250000 })
const B = place({ id: 'b', name: 'B', layer: 0, lat5: 5406000, lon5: -250000 })

describe('nearest place for the position beacon', () => {
  it('AU-NEARBEACON-01 the first fix does not wait for the database; the next names the nearest place and its distance [REQ-06]', async () => {
    const s = new MemoryPlaces([A, B])
    const nearest = nearestPlaceNamer(() => s.asStore())
    expect(nearest(fix(54.05004, -2.5))).toBeNull()
    await flush()
    const r = nearest(fix(54.05004, -2.5))
    expect(r?.id).toBe('a')
    expect(r?.dm).toBeGreaterThan(0)
    expect(r?.dm).toBeLessThan(10)
  })

  it('AU-NEARBEACON-02 one read at a time, a new one only after the position has moved on, and a failed read is tried again [REQ-06]', async () => {
    const s = new MemoryPlaces([A, B])
    const nearest = nearestPlaceNamer(() => s.asStore())
    nearest(fix(54.05004, -2.5))
    nearest(fix(54.05004, -2.5))
    expect(s.calls.filter((c) => c === 'nearest')).toHaveLength(1)
    await flush()
    nearest(fix(54.05004, -2.5))
    expect(s.calls.filter((c) => c === 'nearest')).toHaveLength(1)
    // About 670 m north: nearer to b, read again; the old answer is given meanwhile, with its distance made again.
    const far = fix(54.056, -2.5)
    expect(RENEW_AFTER_M).toBeLessThan(600)
    expect(nearest(far)?.id).toBe('a')
    await flush()
    expect(nearest(far)?.id).toBe('b')
    expect(s.calls.filter((c) => c === 'nearest')).toHaveLength(2)

    const errors: unknown[] = []
    const failing = nearestPlaceNamer(() => ({ nearest: () => Promise.reject(new Error('closed')) }), (e) => errors.push(e))
    expect(failing(fix(54.05, -2.5))).toBeNull()
    await flush()
    expect(errors).toHaveLength(1)
    failing(fix(54.05, -2.5))
    await flush()
    expect(errors).toHaveLength(2)
  })

  it('AU-NEARBEACON-03 with no places open there is no answer and nothing is asked [REQ-06]', () => {
    const nearest = nearestPlaceNamer(() => null)
    expect(nearest(fix(54.05, -2.5))).toBeNull()
  })
})
