import type { PhotoData, SharePort } from '@rocks/core/ports'
import { toBase64 } from '../photoFiles/phone'

interface SharePlugin {
  canShare(): Promise<{ value: boolean }>
  share(o: { title?: string; text?: string; url?: string; files?: string[] }): Promise<unknown>
}
async function load(): Promise<{ p: SharePlugin }> {
  const m = await import('@capacitor/share')
  return { p: m.Share as unknown as SharePlugin }
}

export function isCancel(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return /cancel/i.test(msg)
}

interface FsPlugin {
  writeFile(o: { path: string; data: string; directory: string; recursive: boolean }): Promise<{ uri: string }>
}
/** The picture as a file other apps may read, in the cache folder the app's file provider covers. One at a time: the next replaces it. */
async function asFile(picture: PhotoData): Promise<string> {
  const m = await import('@capacitor/filesystem')
  const fs = { p: m.Filesystem as unknown as FsPlugin }
  const data = toBase64(new Uint8Array(await picture.arrayBuffer()))
  return (await fs.p.writeFile({ path: 'export/interesting-rocks.jpg', data, directory: 'CACHE', recursive: true })).uri
}

export function createPhoneShare(): SharePort {
  return {
    async share({ picture, ...o }): Promise<'shared' | 'cancelled' | 'unsupported'> {
      try {
        const { p } = await load()
        if (!(await p.canShare()).value) return 'unsupported'
        await p.share(picture === undefined ? o : { ...o, files: [await asFile(picture)] })
        return 'shared'
      } catch (e) {
        return isCancel(e) ? 'cancelled' : 'unsupported'
      }
    },
  }
}
