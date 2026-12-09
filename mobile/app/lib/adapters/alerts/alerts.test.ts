import { describe, expect, it } from 'vitest'
import { createAlerts } from './index'

describe('alerts adapter (milestone 1)', () => {
  it('AU-ADAPT-140 the port says it is not available, its calls reject and its listeners are accepted [REQ-12]', async () => {
    const a = createAlerts()
    expect(a.available).toBe(false)
    await expect(a.getStatus()).rejects.toThrow('alerts_unavailable')
    await expect(a.start()).rejects.toThrow('alerts_unavailable')
    const h = await a.addListener('statusChanged', () => undefined)
    await expect(h.remove()).resolves.toBeUndefined()
  })
})
