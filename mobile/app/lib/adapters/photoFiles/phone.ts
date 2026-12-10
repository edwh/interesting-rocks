// The phone's own copies of photos in the app's private storage, Directory.Data/photos/<name> (photos.md section 2 step
// 10): never the phone's gallery, gone with the app. Written and read as base64 through @capacitor/filesystem.
import type { PhotoData, PhotoFilesPort } from '@rocks/core/ports'
import { checkPath } from '../files/phone'

interface FsPlugin {
  writeFile(o: { path: string; data: string; directory: string; recursive: boolean }): Promise<{ uri: string }>
  readFile(o: { path: string; directory: string }): Promise<{ data: string | Blob }>
  deleteFile(o: { path: string; directory: string }): Promise<void>
  readdir(o: { path: string; directory: string }): Promise<{ files: (string | { name: string })[] }>
}
// Capacitor's Directory.Data, written out so no enum import is needed.
const DATA = 'DATA'
const DIR = 'photos'

// {p}, not the plugin itself: a plugin proxy must never be the value of a promise (architecture.md R10).
async function loadFs(): Promise<{ p: FsPlugin }> {
  const m = await import('@capacitor/filesystem')
  return { p: m.Filesystem as unknown as FsPlugin }
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return btoa(s)
}
export function fromBase64(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

function pathOf(name: string): string {
  if (name.includes('/')) throw new Error(`PhotoFiles: bad name "${name}"`)
  const path = `${DIR}/${name}`
  checkPath(path)
  return path
}

export function createPhonePhotoFiles(): PhotoFilesPort {
  return {
    async write(name: string, data: PhotoData): Promise<void> {
      const { p } = await loadFs()
      await p.writeFile({ path: pathOf(name), data: toBase64(new Uint8Array(await data.arrayBuffer())), directory: DATA, recursive: true })
    },
    async read(name: string): Promise<PhotoData | null> {
      const { p } = await loadFs()
      let res: { data: string | Blob }
      try {
        res = await p.readFile({ path: pathOf(name), directory: DATA })
      } catch {
        return null // no such file
      }
      if (typeof res.data !== 'string') return res.data
      const bytes = fromBase64(res.data)
      return new Blob([bytes.buffer as ArrayBuffer], { type: 'image/jpeg' })
    },
    async remove(name: string): Promise<void> {
      const { p } = await loadFs()
      try {
        await p.deleteFile({ path: pathOf(name), directory: DATA })
      } catch {
        // not there: nothing to remove
      }
    },
    async list(): Promise<string[]> {
      const { p } = await loadFs()
      try {
        const r = await p.readdir({ path: DIR, directory: DATA })
        return r.files.map((f) => (typeof f === 'string' ? f : f.name))
      } catch {
        return [] // no folder yet
      }
    },
  }
}
