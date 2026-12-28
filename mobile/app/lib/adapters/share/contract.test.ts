import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserShare } from './browser'
import { FakeShare } from './fake'
import { createPhoneShare } from './phone'

const native = vi.hoisted(() => ({ can: true, error: null as Error | null, shared: [] as unknown[], written: [] as unknown[] }))
vi.mock('@capacitor/filesystem', async () => {
  const { pluginProxy } = await import('../testing')
  return { Filesystem: pluginProxy({ writeFile: async (o: { path: string }) => (native.written.push(o), { uri: `file:///cache/${o.path}` }) }) }
})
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
  native.written.length = 0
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

  it('AU-ADAPT-84 a picture goes with the words as a file: on the phone from the cache folder other apps may read, in a browser as a File where it takes files, else without it [REQ-22]', async () => {
    const picture = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' })
    expect(await createPhoneShare().share({ title: 'A', text: 'Words', picture })).toBe('shared')
    expect(native.written).toEqual([{ path: 'export/interesting-rocks.jpg', data: '/9j/', directory: 'CACHE', recursive: true }])
    expect(native.shared).toEqual([{ title: 'A', text: 'Words', files: ['file:///cache/export/interesting-rocks.jpg'] }])
    const got: { text?: string; files?: File[] }[] = []
    const nav = (can: boolean) => ({ canShare: () => can, share: async (o: { text?: string; files?: File[] }) => void got.push(o) }) as unknown as Navigator
    await createBrowserShare(nav(true)).share({ text: 'Words', picture })
    await createBrowserShare(nav(false)).share({ text: 'Words', picture })
    expect(got.map((o) => [o.text, o.files?.map((f) => [f.name, f.type, f.size])])).toEqual([['Words', [['interesting-rocks.jpg', 'image/jpeg', 3]]], ['Words', undefined]])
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
