// The photo files (photos.md section 2 step 10): the fake and the browser adapter keep the same contract (D-ARCH-04). This
// test DOM has no IndexedDB, so the browser adapter is seen here in its memory fallback; the IndexedDB path is the browser
// end-to-end tests' (build step 10). The phone's base64 helpers are checked both ways.
import { describe, expect, it } from 'vitest'
import type { PhotoFilesPort } from '@rocks/core/ports'
import { createBrowserPhotoFiles } from './browser'
import { MemoryPhotoFiles } from './fake'
import { fromBase64, toBase64 } from './phone'

async function contract(files: PhotoFilesPort): Promise<void> {
  expect(await files.read('a.jpg')).toBeNull()
  await files.write('a.jpg', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 7])], { type: 'image/jpeg' }))
  const back = await files.read('a.jpg')
  expect(back?.size).toBe(4)
  expect([...new Uint8Array(await back!.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff, 7])
  expect(await files.list()).toEqual(['a.jpg'])
  await files.remove('a.jpg')
  expect(await files.read('a.jpg')).toBeNull()
  expect(await files.list()).toEqual([])
  await files.remove('a.jpg') // not there: no error
}

describe('the photo files', () => {
  it('AU-PHOTO-03 the fake and the browser adapter write, read back byte for byte and remove, and removing twice is no error [REQ-22]', async () => {
    await contract(new MemoryPhotoFiles())
    await contract(createBrowserPhotoFiles(undefined))
    const failing = new MemoryPhotoFiles()
    failing.setFailing(true)
    await expect(failing.read('a.jpg')).rejects.toThrow(/failure switch/)
  })

  it('AU-PHOTO-03 the phone keeps the file as base64 and reads back the same bytes, large files included [REQ-22]', () => {
    const bytes = new Uint8Array(200001).map((_, i) => (i * 31) % 256)
    expect(fromBase64(toBase64(bytes))).toEqual(bytes)
    expect(toBase64(new Uint8Array([0xff, 0xd8, 0xff]))).toBe('/9j/')
  })
})
