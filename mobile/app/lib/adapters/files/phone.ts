import type { FilesPort } from '@rocks/core/ports'
import { isCancel } from '../share/phone'

interface FsPlugin {
  writeFile(o: { path: string; data: string; directory: string; encoding: string; recursive: boolean }): Promise<{ uri: string }>
  appendFile(o: { path: string; data: string; directory: string; encoding: string }): Promise<void>
  readFile(o: { path: string; directory: string; encoding: string }): Promise<{ data: string | Blob }>
  deleteFile(o: { path: string; directory: string }): Promise<void>
}
interface SharePlugin {
  share(o: { title?: string; files: string[] }): Promise<unknown>
}
// Capacitor's Directory.Data, Directory.Cache and Encoding.UTF8 values, written out so no enum import is needed.
const DATA = 'DATA'
const CACHE = 'CACHE'
const UTF8 = 'utf8'

async function loadFs(): Promise<{ p: FsPlugin }> {
  const m = await import('@capacitor/filesystem')
  return { p: m.Filesystem as unknown as FsPlugin }
}
async function loadShare(): Promise<{ p: SharePlugin }> {
  const m = await import('@capacitor/share')
  return { p: m.Share as unknown as SharePlugin }
}

/** A path inside the private data folder: relative, no `..`, no leading slash (it is never built from user text). */
export function checkPath(path: string): void {
  if (path === '' || path.startsWith('/') || path.split('/').includes('..')) throw new Error(`Files: bad path "${path}"`)
}

export function createPhoneFiles(): FilesPort {
  return {
    async writeText(path, text, o): Promise<void> {
      checkPath(path)
      const { p } = await loadFs()
      if (o?.append) {
        try {
          await p.appendFile({ path, data: text, directory: DATA, encoding: UTF8 })
          return
        } catch {
          // the file does not exist yet: fall through and create it
        }
      }
      await p.writeFile({ path, data: text, directory: DATA, encoding: UTF8, recursive: true })
    },
    async readText(path): Promise<string | null> {
      checkPath(path)
      try {
        const { p } = await loadFs()
        const r = await p.readFile({ path, directory: DATA, encoding: UTF8 })
        return typeof r.data === 'string' ? r.data : await r.data.text()
      } catch {
        return null
      }
    },
    async remove(path): Promise<void> {
      checkPath(path)
      try {
        const { p } = await loadFs()
        await p.deleteFile({ path, directory: DATA })
      } catch {
        // already gone
      }
    },
    async exportFile(o): Promise<'shared' | 'saved' | 'cancelled'> {
      const { p } = await loadFs()
      const written = await p.writeFile({ path: `export/${o.fileName}`, data: o.text, directory: CACHE, encoding: UTF8, recursive: true })
      try {
        const { p: share } = await loadShare()
        await share.share({ title: o.fileName, files: [written.uri] })
        return 'shared'
      } catch (e) {
        if (isCancel(e)) return 'cancelled'
        throw e
      }
    },
  }
}
