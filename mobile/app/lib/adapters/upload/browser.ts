// The browser build (tests and the web) uploads exactly as the phone does: Uppy's XHR upload.
import type { UploadPort } from '@rocks/core/ports'
import { createUppyUpload } from './uppy'

export function createBrowserUpload(): UploadPort {
  return createUppyUpload()
}
