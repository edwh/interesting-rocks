import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserShare } from './browser'
import { FakeShare } from './fake'
import { createPhoneShare } from './phone'

const native = vi.hoisted(() => ({ can: true, error: null as Error | null, shared: [] as unknown[] }))
vi.mock('@capacitor/share', async () => {
  const { pluginProxy } = await import('../testing')
  return {
    Share: pluginProxy({
      canShare: async () => ({ value: native.can }),
      share: async (o: unknown) => {
        if (native.error) throw native.error
        native.shared.push(o)
      },
    }),
  }
})

beforeEach(() => {
  native.can = true
  native.error = null
  native.shared.length = 0
})

describe('SharePort', () => {
  it('AU-ADAPT-80 the phone shares through the system sheet and reports shared [REQ-03]', async () => {
    expect(await createPhoneShare().share({ title: 'A', url: 'https://x.test/#a' })).toBe('shared')
    expect(native.shared).toEqual([{ title: 'A', url: 'https://x.test/#a' }])
  })

  it('AU-ADAPT-81 the phone reports cancelled when the person backs out and unsupported when sharing is not offered [REQ-03]', async () => {
    native.error = new Error('Share canceled')
    expect(await createPhoneShare().share({ text: 'x' })).toBe('cancelled')
    native.error = null
    native.can = false
    expect(await createPhoneShare().share({ text: 'x' })).toBe('unsupported')
  })

  it('AU-ADAPT-82 the browser uses navigator.share, reports an abort as cancelled, and otherwise copies the link [REQ-03]', async () => {
    const shared: unknown[] = []
    expect(await createBrowserShare({ share: async (o: unknown) => void shared.push(o) } as unknown as Navigator).share({ url: 'u' })).toBe('shared')
    expect(shared).toEqual([{ url: 'u' }])
    const abort = { share: async () => { throw new DOMException('x', 'AbortError') } } as unknown as Navigator
    expect(await createBrowserShare(abort).share({ url: 'u' })).toBe('cancelled')
    const copied: string[] = []
    const clip = { clipboard: { writeText: async (s: string) => void copied.push(s) } } as unknown as Navigator
    expect(await createBrowserShare(clip).share({ url: 'https://x.test/#a' })).toBe('unsupported')
    expect(copied).toEqual(['https://x.test/#a'])
  })

  it('AU-ADAPT-83 the fake records calls, answers what it is told and can fail [REQ-03]', async () => {
    const f = new FakeShare()
    f.result = 'cancelled'
    expect(await f.share({ text: 'a' })).toBe('cancelled')
    f.setFailing(true)
    await expect(f.share({ text: 'b' })).rejects.toThrow()
    expect(f.calls).toHaveLength(2)
  })
})
