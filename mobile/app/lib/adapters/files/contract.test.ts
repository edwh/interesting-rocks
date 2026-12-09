import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FilesPort } from '@rocks/core/ports'
import { createBrowserFiles } from './browser'
import { FakeFiles } from './fake'
import { createPhoneFiles } from './phone'

const disk = vi.hoisted(() => ({ files: new Map<string, string>(), shared: [] as unknown[], shareError: null as Error | null }))
vi.mock('@capacitor/filesystem', async () => {
  const { pluginProxy } = await import('../testing')
  const key = (o: { path: string; directory: string }) => `${o.directory}/${o.path}`
  return {
    Filesystem: pluginProxy({
      writeFile: async (o: { path: string; data: string; directory: string }) => {
        disk.files.set(key(o), o.data)
        return { uri: `file:///${key(o)}` }
      },
      appendFile: async (o: { path: string; data: string; directory: string }) => {
        if (!disk.files.has(key(o))) throw new Error('File does not exist')
        disk.files.set(key(o), disk.files.get(key(o)) + o.data)
      },
      readFile: async (o: { path: string; directory: string }) => {
        if (!disk.files.has(key(o))) throw new Error('File does not exist')
        return { data: disk.files.get(key(o)) }
      },
      deleteFile: async (o: { path: string; directory: string }) => {
        if (!disk.files.delete(key(o))) throw new Error('File does not exist')
      },
    }),
  }
})
vi.mock('@capacitor/share', async () => {
  const { pluginProxy } = await import('../testing')
  return {
    Share: pluginProxy({
      share: async (o: unknown) => {
        if (disk.shareError) throw disk.shareError
        disk.shared.push(o)
      },
    }),
  }
})

beforeEach(() => {
  disk.files.clear()
  disk.shared.length = 0
  disk.shareError = null
  globalThis.localStorage.clear()
})

const makers: [string, () => FilesPort][] = [
  ['fake', () => new FakeFiles()],
  ['browser', () => createBrowserFiles(globalThis.localStorage)],
  ['phone', () => createPhoneFiles()],
]

describe.each(makers)('FilesPort contract: %s', (_n, make) => {
  it('AU-ADAPT-90 text is written, appended, read back and removed; an absent file reads as null [REQ-15]', async () => {
    const f = make()
    expect(await f.readText('logs/a.jsonl')).toBeNull()
    await f.writeText('logs/a.jsonl', 'one\n')
    await f.writeText('logs/a.jsonl', 'two\n', { append: true })
    expect(await f.readText('logs/a.jsonl')).toBe('one\ntwo\n')
    await f.writeText('logs/a.jsonl', 'fresh')
    expect(await f.readText('logs/a.jsonl')).toBe('fresh')
    await f.remove('logs/a.jsonl')
    expect(await f.readText('logs/a.jsonl')).toBeNull()
  })

  it('AU-ADAPT-91 appending to a file that does not exist yet creates it, and removing an absent file is quiet [REQ-15]', async () => {
    const f = make()
    await f.writeText('new.txt', 'x', { append: true })
    expect(await f.readText('new.txt')).toBe('x')
    await expect(f.remove('never.txt')).resolves.toBeUndefined()
  })
})

describe('FilesPort paths and export', () => {
  it('AU-ADAPT-92 a path that leaves the data folder is refused by the phone and the browser adapters [REQ-15]', async () => {
    for (const f of [createPhoneFiles(), createBrowserFiles(globalThis.localStorage)]) {
      await expect(f.writeText('../x', 'a')).rejects.toThrow(/bad path/)
      await expect(f.readText('/etc/passwd')).rejects.toThrow(/bad path/)
    }
  })

  it('AU-ADAPT-93 the phone writes an export to the cache folder and hands it to the share sheet [REQ-15]', async () => {
    expect(await createPhoneFiles().exportFile({ fileName: 'places.gpx', mime: 'application/gpx+xml', text: '<gpx/>' })).toBe('shared')
    expect(disk.files.get('CACHE/export/places.gpx')).toBe('<gpx/>')
    expect(disk.shared).toEqual([{ title: 'places.gpx', files: ['file:///CACHE/export/places.gpx'] }])
  })

  it('AU-ADAPT-94 backing out of the share sheet answers cancelled; any other failure rejects [REQ-15]', async () => {
    disk.shareError = new Error('Share canceled')
    expect(await createPhoneFiles().exportFile({ fileName: 'a.txt', mime: 'text/plain', text: 'a' })).toBe('cancelled')
    disk.shareError = new Error('boom')
    await expect(createPhoneFiles().exportFile({ fileName: 'a.txt', mime: 'text/plain', text: 'a' })).rejects.toThrow('boom')
  })

  it('AU-ADAPT-95 the fake records exports, answers what it is told and rejects when its failure switch is on [REQ-15]', async () => {
    const f = new FakeFiles()
    f.exportResult = 'saved'
    expect(await f.exportFile({ fileName: 'a', mime: 'text/plain', text: 'x' })).toBe('saved')
    expect(f.exported).toHaveLength(1)
    f.setFailing(true)
    await expect(f.readText('a')).rejects.toThrow()
  })

  it('AU-ADAPT-96 the browser exports through a download link and answers saved [REQ-15]', async () => {
    const created: string[] = []
    URL.createObjectURL = () => 'blob:x'
    URL.revokeObjectURL = () => undefined
    const clicks: string[] = []
    const realCreate = document.createElement.bind(document)
    const doc = { ...document, createElement: (t: string) => {
      const el = realCreate(t)
      el.click = () => clicks.push((el as HTMLAnchorElement).download)
      created.push(t)
      return el
    }, body: document.body } as unknown as Document
    expect(await createBrowserFiles(globalThis.localStorage, doc).exportFile({ fileName: 'p.gpx', mime: 'text/plain', text: 'x' })).toBe('saved')
    expect(clicks).toEqual(['p.gpx'])
  })
})
