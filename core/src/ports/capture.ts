// Getting a photo for a visit log (photos.md sections 2 and 4, build step 7): taken with the phone's own camera or chosen
// from the phone, already made small (at most 2048 px on its long side), a JPEG, upright, with its metadata taken out. On a
// phone it is the Capacitor camera plugin (takePhoto, chooseFromGallery); in the browser build a file input and a canvas;
// in tests a fake. The port never asks for a permission itself and never writes to the phone's gallery: the bytes are kept
// by the screen until Save report, which hands them to the photo outbox and so to the app's own storage (PhotoFilesPort).
import type { FilePos } from '../photos/jpeg'
import type { PhotoData } from './upload'

export type CaptureSource = 'camera' | 'library'

export interface CapturedPhoto {
  /** The JPEG to keep and send. */
  data: PhotoData
  width: number
  height: number
  /** A chosen photo's position from its own file (photos.md section 5); always null for a camera photo. */
  filePos: FilePos | null
}

/**
 * Why no photo came back (photos.md section 2 steps 3 and 4, section 4):
 * cancelled (adds nothing, says nothing); camera_denied (refused now or before: the dialog photo.camera_off_*);
 * camera_none (photo.camera_none); bad_format (photo.bad_format); too_small (photo.too_small); read_failed
 * (photo.read_failed: the picker or the camera failed, or the file could not be read).
 */
export type CaptureProblem = 'cancelled' | 'camera_denied' | 'camera_none' | 'bad_format' | 'too_small' | 'read_failed'

export type CaptureResult = { ok: true; photo: CapturedPhoto } | { ok: false; problem: CaptureProblem }

export interface CapturePort {
  /** Opens the camera or the picker and resolves when the person is done. Never rejects. */
  capture(source: CaptureSource): Promise<CaptureResult>
}
