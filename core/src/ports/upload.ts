// The photo upload (photos.md section 3, decision I-41). The HTTP port carries JSON text only (D-ARCH-05), so a photo goes
// through its own port: one multipart request, the part `record` (JSON text) before the part `file` (the JPEG), with the
// device's bearer. Phone and browser both use Uppy's XHR upload in the WebView (mobile/app/lib/adapters/upload). The port
// never retries: the one retry policy is the sync engine's (D-API-10, architecture.md 8.2).
import type { HttpResponse } from './http'

/** A file's bytes: a Blob in the WebView (core names no DOM type; a Blob fits this shape). */
export interface PhotoData {
  readonly size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface UploadRequest {
  url: string
  /** The device token, read from secure storage for this send; null sends no bearer. */
  token: string | null
  /** The record as JSON text: the part `record`, sent before the file. */
  record: string
  file: PhotoData
  /** The file's name in the request, `<client id>.jpg`. */
  fileName: string
  /** The upload ends as a timeout when this long passes with no progress (photos.md section 3: 60 s). */
  stallMs: number
  /** Bytes sent so far and the total, as the upload goes. */
  onProgress?: (sent: number, total: number) => void
}

export interface ImageRequest {
  url: string
  token: string | null
  timeoutMs: number
}

export interface UploadPort {
  /** The server's answer, whatever its status (header names lower-case). Rejects only with TransportError. */
  send(r: UploadRequest): Promise<HttpResponse>
  /**
   * Fetches a picture of the person's own (E31, the author's small copy) with the device's bearer: the bytes on a 200, else
   * null with the status (0 when the server could not be reached). Never rejects. The HTTP port carries JSON text only.
   */
  fetchImage(r: ImageRequest): Promise<{ status: number; data: PhotoData | null }>
}

/**
 * The phone's own copies of photos (photos.md section 2 step 10): `Directory.Data/photos/<name>` on a phone, IndexedDB in
 * the browser build. Never the phone's gallery. Names are `<client id>.jpg` (and later `<client id>-t.jpg` for the small
 * copy kept once the server has decided).
 */
export interface PhotoFilesPort {
  write(name: string, data: PhotoData): Promise<void>
  /** null when there is no such file. */
  read(name: string): Promise<PhotoData | null>
  /** Removing a file that is not there is not an error. */
  remove(name: string): Promise<void>
  /** Every name kept, in no order: for deleting the files whose rows are gone. */
  list(): Promise<string[]>
}

/** The file name of the small copy kept for a photo with no copy of its own on this phone (E31). */
export const photoThumbName = (clientId: string): string => `${clientId}-t.jpg`

/** The photo's client id a kept file belongs to, or null for a name of no photo. */
export function photoIdOfFile(name: string): string | null {
  const m = /^([0-9a-f-]{36})(-t)?\.jpg$/.exec(name)
  return m === null ? null : (m[1] as string)
}

/** The file name of a photo's own copy. */
export const photoFileName = (clientId: string): string => `${clientId}.jpg`
