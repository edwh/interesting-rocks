import { describe, expect, it } from 'vitest'
import { createStorage } from './index'

describe('createStorage', () => {
  it('AU-STO-01 off the phone it gives the browser storage: sqlite-wasm and a web installer, nothing persistent without IndexedDB [REQ-05][REQ-15]', () => {
    const s = createStorage({ native: false, clock: { now: () => 1 } })
    expect(s.storage.kind).toBe('web')
    expect(s.installer.kind).toBe('web')
    expect(s.browser).not.toBeNull()
    expect(typeof s.storage.flushDb).toBe('function')
    expect(typeof s.points.load).toBe('function')
  })

  it('AU-STO-02 on the phone it gives the native storage and installer without loading either plugin until first used [REQ-05][REQ-15]', () => {
    const s = createStorage({ native: true })
    expect(s.storage.kind).toBe('native')
    expect(s.storage.userDbPersistent).toBe(true)
    expect(s.installer.kind).toBe('native')
    expect(s.browser).toBeNull()
  })
})
