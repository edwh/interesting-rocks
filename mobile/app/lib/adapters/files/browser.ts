import type { FilesPort } from '@rocks/core/ports'
import { checkPath } from './phone'

const PREFIX = 'ir.file.'

/**
 * localStorage under `ir.file.<path>` (text only, small: the log and a few settings) and a Blob download for
 * exportFile.
 */
export function createBrowserFiles(storage: Storage = globalThis.localStorage, doc: Document = globalThis.document): FilesPort {
  return {
    async writeText(path, text, o): Promise<void> {
      checkPath(path)
      const prev = o?.append ? (storage.getItem(PREFIX + path) ?? '') : ''
      storage.setItem(PREFIX + path, prev + text)
    },
    async readText(path): Promise<string | null> {
      checkPath(path)
      return storage.getItem(PREFIX + path)
    },
    async remove(path): Promise<void> {
      checkPath(path)
      storage.removeItem(PREFIX + path)
    },
    async exportFile(o): Promise<'shared' | 'saved' | 'cancelled'> {
      const url = URL.createObjectURL(new Blob([o.text], { type: o.mime }))
      try {
        const a = doc.createElement('a')
        a.href = url
        a.download = o.fileName
        a.rel = 'noopener'
        doc.body.appendChild(a)
        a.click()
        a.remove()
      } finally {
        URL.revokeObjectURL(url)
      }
      return 'saved'
    },
  }
}
