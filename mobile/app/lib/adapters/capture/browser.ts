// The browser build's camera and picker (photos.md section 4): a file input, `capture="environment"` for "Take a photo"
// (a phone's browser opens its camera; a computer's opens the file chooser), then the shared preparation: a JPEG within
// 2048 px and upright kept as it is without its metadata, anything else drawn once through a canvas. A chosen file's
// position is read from its own EXIF before anything is taken out. Closing the chooser is a cancel (the input's cancel
// event, or the page getting focus back with no file).
import type { CapturePort, CaptureResult, CaptureSource, PhotoData } from '@rocks/core/ports'
import { preparePhoto, type RedrawFn } from '@rocks/core/photos'
import { canvasRedraw, jpegBlob } from './redraw'

/** Opens the chooser and resolves with the file picked, or null when the person closed it. */
export type PickFile = (source: CaptureSource) => Promise<PhotoData | null>

/** Gives up waiting for a file this long after the page has its focus back with none (some browsers send no cancel). */
const FOCUS_GRACE_MS = 1500

export const pickWithInput: PickFile = (source) =>
  new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    if (source === 'camera') input.setAttribute('capture', 'environment')
    input.setAttribute('data-testid', 'photo-file-input')
    input.style.display = 'none'
    let done = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (f: PhotoData | null): void => {
      if (done) return
      done = true
      if (timer !== null) clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
      input.remove()
      resolve(f)
    }
    const onFocus = (): void => {
      timer = setTimeout(() => finish(input.files?.[0] ?? null), FOCUS_GRACE_MS)
    }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => finish(null))
    document.body.appendChild(input)
    window.addEventListener('focus', onFocus)
    input.click()
  })

export function createBrowserCapture(deps: { pick?: PickFile; redraw?: RedrawFn } = {}): CapturePort {
  const pick = deps.pick ?? pickWithInput
  const redraw = deps.redraw ?? canvasRedraw
  return {
    async capture(source: CaptureSource): Promise<CaptureResult> {
      let file: PhotoData | null
      try {
        file = await pick(source)
      } catch {
        return { ok: false, problem: 'read_failed' }
      }
      if (file === null) return { ok: false, problem: 'cancelled' }
      return preparePhoto(file, { source, redraw, toData: jpegBlob })
    },
  }
}
