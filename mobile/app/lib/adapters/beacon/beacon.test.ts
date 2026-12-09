import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { BEACON_PREFIX, createBeacon } from './index'
import { FakeBeacon } from './fake'

describe('beacon adapter', () => {
  const clock = new FakeClock({ monotonicMs: 1234.6 })

  it('AU-ADAPT-130 a debug build writes one console line per beacon with the name, the monotonic time and the data [REQ-02]', () => {
    const lines: string[] = []
    createBeacon({ config: { build: 'debug' }, clock }, { info: (l) => lines.push(l) }).emit('pins-ready', { n: 119573, ms: 812 })
    expect(lines).toHaveLength(1)
    expect(lines[0]?.startsWith(BEACON_PREFIX)).toBe(true)
    expect(JSON.parse(lines[0]!.slice(BEACON_PREFIX.length))).toEqual({ name: 'pins-ready', t: 1235, n: 119573, ms: 812 })
  })

  it('AU-ADAPT-131 an e2e build writes beacons too, a release build and a silent test write none [REQ-02]', () => {
    const lines: string[] = []
    const sink = { info: (l: string) => void lines.push(l) }
    createBeacon({ config: { build: 'e2e' }, clock }, sink).emit('app-ready')
    expect(lines).toHaveLength(1)
    createBeacon({ config: { build: 'release' }, clock }, sink).emit('app-ready')
    createBeacon({ config: { build: 'debug' }, clock, silent: true }, sink).emit('app-ready')
    expect(lines).toHaveLength(1)
  })

  it('AU-ADAPT-132 a console that throws never breaks the caller [REQ-02]', () => {
    const sink = { info: () => { throw new Error('no console') } }
    expect(() => createBeacon({ config: { build: 'debug' }, clock }, sink).emit('x')).not.toThrow()
  })

  it('AU-ADAPT-133 the fake records events in order and can be made to fail [REQ-02]', () => {
    const b = new FakeBeacon()
    b.emit('a')
    b.emit('b', { n: 1 })
    expect(b.names()).toEqual(['a', 'b'])
    b.setFailing(true)
    expect(() => b.emit('c')).toThrow()
  })
})
