// On the phone the upload is Uppy's XHR in the WebView too (photos.md section 3): a cross-origin request from
// https://localhost (Android) or capacitor://localhost (iPhone), both in the server's CORS_ORIGINS. Capacitor's HTTP patch
// stays off (D-ARCH-05), so this is the WebView's own XMLHttpRequest.
import type { UploadPort } from '@rocks/core/ports'
import { createUppyUpload } from './uppy'

export function createPhoneUpload(): UploadPort {
  return createUppyUpload()
}
