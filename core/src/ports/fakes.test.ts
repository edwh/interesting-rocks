import { describe, expect, it } from 'vitest'
import { FakeClock, MemoryFiles, MemoryPrefs, MemorySecureStore } from './fakes'

describe('FakeClock', () => {
  it('CU-PORT-01 now and monotonic start where told and move only when advanced [REQ-15]', () => {
    const c = new FakeClock({ nowMs: 1_000, monotonicMs: 50 })
    expect(c.now()).toBe(1_000)
    expect(c.monotonic()).toBe(50)
    c.advance(250)
    expect(c.now()).toBe(1_250)
    expect(c.monotonic()).toBe(300)
  })

  it('CU-PORT-02 after runs due timers in due order, ties in creation order, and not before they are due [REQ-15]', () => {
    const c = new FakeClock()
    const seen: string[] = []
    c.after(30, () => seen.push('c'))
    c.after(10, () => seen.push('a'))
    c.after(10, () => seen.push('b'))
    c.advance(9)
    expect(seen).toEqual([])
    c.advance(1)
    expect(seen).toEqual(['a', 'b'])
    c.advance(100)
    expect(seen).toEqual(['a', 'b', 'c'])
  })

  it('CU-PORT-03 a timer set by a timer inside one advance also runs when it falls inside the window [REQ-15]', () => {
    const c = new FakeClock()
    const seen: number[] = []
    c.after(10, () => {
      seen.push(c.now())
      c.after(5, () => seen.push(c.now()))
    })
    c.advance(100)
    expect(seen).toEqual([10, 15])
    expect(c.now()).toBe(100)
  })

  it('CU-PORT-04 every repeats until cancelled and cancel stops a pending after [REQ-15]', () => {
    const c = new FakeClock()
    let ticks = 0
    const stop = c.every(10, () => ticks++)
    let fired = false
    const cancel = c.after(15, () => (fired = true))
    cancel()
    c.advance(35)
    expect(ticks).toBe(3)
    stop()
    c.advance(100)
    expect(ticks).toBe(3)
    expect(fired).toBe(false)
    expect(c.pending()).toBe(0)
  })

  it('CU-PORT-05 offsetMinutes follows setOffset [REQ-15]', () => {
    const c = new FakeClock()
    expect(c.offsetMinutes(0)).toBe(0)
    c.setOffset(60)
    expect(c.offsetMinutes(123)).toBe(60)
  })

  it('CU-PORT-06 the failure switch makes timers throw when scheduled [REQ-15]', () => {
    const c = new FakeClock()
    c.setFailing(true)
    expect(() => c.after(1, () => {})).toThrow()
    c.setFailing(false)
    expect(() => c.after(1, () => {})).not.toThrow()
  })
})

describe('MemoryPrefs', () => {
  it('CU-PORT-07 get returns the stored value or the fallback, set and remove round-trip [REQ-15]', async () => {
    const p = new MemoryPrefs()
    expect(await p.get('ir.a', 7)).toBe(7)
    await p.set('ir.a', { x: [1, 2] })
    expect(await p.get('ir.a', null)).toEqual({ x: [1, 2] })
    await p.remove('ir.a')
    expect(await p.get('ir.a', 'none')).toBe('none')
  })

  it('CU-PORT-08 corrupt JSON returns the fallback and never rejects [REQ-15]', async () => {
    const p = new MemoryPrefs()
    p.putRaw('ir.bad', '{not json')
    expect(await p.get('ir.bad', 'fb')).toBe('fb')
  })

  it('CU-PORT-09 the failure switch rejects writes and makes reads return the fallback [REQ-15]', async () => {
    const p = new MemoryPrefs()
    await p.set('ir.a', 1)
    p.setFailing(true)
    expect(await p.get('ir.a', 0)).toBe(0)
    await expect(p.set('ir.a', 2)).rejects.toThrow()
    await expect(p.remove('ir.a')).rejects.toThrow()
    p.setFailing(false)
    expect(await p.get('ir.a', 0)).toBe(1)
  })

  it('CU-PORT-10 a key outside the ir. namespace is refused [REQ-15]', async () => {
    const p = new MemoryPrefs()
    await expect(p.set('other', 1)).rejects.toThrow(/ir\./)
  })
})

// The fakes are test equipment: their tests carry REQ-15, not the requirement of the port they stand in for, since
// no change to the product can make them fail (review 2, TQ-07).
describe('MemorySecureStore', () => {
  it('CU-PORT-11 get is null when absent, set and remove round-trip [REQ-15]', async () => {
    const s = new MemorySecureStore()
    expect(await s.get('ir.device.token')).toBeNull()
    await s.set('ir.device.token', 'abc')
    expect(await s.get('ir.device.token')).toBe('abc')
    await s.remove('ir.device.token')
    expect(await s.get('ir.device.token')).toBeNull()
  })

  it('CU-PORT-12 failNextGet answers null once for a key that exists, then recovers [REQ-15]', async () => {
    const s = new MemorySecureStore()
    await s.set('k', 'v')
    s.failNextGet()
    expect(await s.get('k')).toBeNull()
    expect(await s.get('k')).toBe('v')
  })

  it('CU-PORT-13 the failure switch rejects writes and reads null [REQ-15]', async () => {
    const s = new MemorySecureStore()
    await s.set('k', 'v')
    s.setFailing(true)
    expect(await s.get('k')).toBeNull()
    await expect(s.set('k', 'w')).rejects.toThrow()
    await expect(s.remove('k')).rejects.toThrow()
    s.setFailing(false)
    expect(await s.get('k')).toBe('v')
  })
})

describe('MemoryFiles', () => {
  it('CU-PORT-14 writeText, append, readText and remove round-trip, and a missing file reads null [REQ-15]', async () => {
    const f = new MemoryFiles()
    expect(await f.readText('logs/a.txt')).toBeNull()
    await f.writeText('logs/a.txt', 'one\n')
    await f.writeText('logs/a.txt', 'two\n', { append: true })
    expect(await f.readText('logs/a.txt')).toBe('one\ntwo\n')
    await f.writeText('logs/a.txt', 'three\n')
    expect(await f.readText('logs/a.txt')).toBe('three\n')
    await f.remove('logs/a.txt')
    expect(await f.readText('logs/a.txt')).toBeNull()
    await f.remove('logs/a.txt')
  })

  it('CU-PORT-15 exportFile records the export and answers as told [REQ-15]', async () => {
    const f = new MemoryFiles()
    expect(await f.exportFile({ fileName: 'log.txt', mime: 'text/plain', text: 'x' })).toBe('shared')
    f.exportResult = 'cancelled'
    expect(await f.exportFile({ fileName: 'b.txt', mime: 'text/plain', text: 'y' })).toBe('cancelled')
    expect(f.exported.map((e) => e.fileName)).toEqual(['log.txt', 'b.txt'])
  })

  it('CU-PORT-16 the failure switch rejects every call [REQ-15]', async () => {
    const f = new MemoryFiles()
    await f.writeText('a', 'x')
    f.setFailing(true)
    await expect(f.writeText('a', 'y')).rejects.toThrow()
    await expect(f.readText('a')).rejects.toThrow()
    await expect(f.remove('a')).rejects.toThrow()
    await expect(f.exportFile({ fileName: 'a', mime: 'text/plain', text: '' })).rejects.toThrow()
    f.setFailing(false)
    expect(await f.readText('a')).toBe('x')
  })
})
