import { describe, expect, it } from 'vitest'
import { LabelCache } from './LabelCache'

function source() {
  const asked: number[][] = []
  const fn = async (rows: number[]) => {
    asked.push([...rows])
    return new Map(rows.filter((r) => r < 1000).map((r) => [r, `Place ${r}`]))
  }
  return { fn, asked }
}

describe('LabelCache', () => {
  it('CU-LABEL-01 asks the store only for rows it does not hold, and answers from memory afterwards [REQ-15]', async () => {
    const s = source()
    const c = new LabelCache(s.fn)
    expect(c.get(1)).toBeUndefined()
    expect(await c.ensure([1, 2, 3])).toEqual([1, 2, 3])
    expect(c.get(2)).toBe('Place 2')
    expect(await c.ensure([2, 3, 4])).toEqual([4])
    expect(s.asked).toEqual([[1, 2, 3], [4]])
    expect(await c.ensure([1, 4])).toEqual([])
    expect(s.asked).toHaveLength(2)
  })

  it('CU-LABEL-02 does not ask twice for a row that is already on its way [REQ-15]', async () => {
    const s = source()
    const c = new LabelCache(s.fn)
    const [a, b] = await Promise.all([c.ensure([1, 2]), c.ensure([2, 3])])
    expect(a).toEqual([1, 2])
    expect(b).toEqual([3])
    expect(s.asked).toEqual([[1, 2], [3]])
  })

  it('CU-LABEL-03 forgets the longest unused name once it holds more than its limit [REQ-15]', async () => {
    const s = source()
    const c = new LabelCache(s.fn, 3)
    await c.ensure([1, 2, 3])
    c.get(1) // 1 is now the most recently used
    await c.ensure([4])
    expect(c.get(2)).toBeUndefined()
    expect(c.get(1)).toBe('Place 1')
    expect(c.get(3)).toBe('Place 3')
    expect(c.get(4)).toBe('Place 4')
    expect(c.size).toBe(3)
  })

  it('CU-LABEL-04 holds 2,000 names by default [REQ-15]', async () => {
    const s = source()
    const c = new LabelCache(s.fn)
    await c.ensure(Array.from({ length: 2500 }, (_, i) => (i % 900) + 1))
    expect(c.size).toBe(900)
    expect(LabelCache.DEFAULT_LIMIT).toBe(2000)
  })

  it('CU-LABEL-05 gives nothing, rather than failing, when the store cannot answer, and asks again next time [REQ-15]', async () => {
    let fail = true
    const errors: unknown[] = []
    const c = new LabelCache(async (rows) => {
      if (fail) throw new Error('database closed')
      return new Map(rows.map((r) => [r, `P${r}`]))
    }, 10, (e) => errors.push(e))
    expect(await c.ensure([1])).toEqual([])
    expect(errors).toHaveLength(1)
    fail = false
    expect(await c.ensure([1])).toEqual([1])
  })

  it('CU-LABEL-06 leaves a row out when the store has no name for it [REQ-15]', async () => {
    const s = source()
    const c = new LabelCache(s.fn)
    expect(await c.ensure([5, 5000])).toEqual([5])
    expect(c.get(5000)).toBeUndefined()
  })

  it('CU-LABEL-07 empties on clear, for a replaced database [REQ-15]', async () => {
    const s = source()
    const c = new LabelCache(s.fn)
    await c.ensure([1])
    c.clear()
    expect(c.size).toBe(0)
    expect(c.get(1)).toBeUndefined()
  })
})
