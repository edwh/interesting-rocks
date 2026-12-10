// The one drawing through a canvas that photos.md section 4 allows: decode the picture (createImageBitmap, turning it by its
// EXIF Orientation unless the camera plugin already did), draw it at most 2048 px on its long side, encode a JPEG at 0.85.
// The WebView's own decoder, so it is the same on a phone and in the browser build. A canvas writes no metadata at all.
import type { PhotoData } from '@rocks/core/ports'
import type { RedrawFn, Redrawn } from '@rocks/core/photos'

const asBlob = async (d: PhotoData): Promise<Blob> => (d instanceof Blob ? d : new Blob([await d.arrayBuffer()]))

export const canvasRedraw: RedrawFn = async (data, o): Promise<Redrawn | null> => {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  const bmp = await createImageBitmap(await asBlob(data), { imageOrientation: o.turn ? 'from-image' : 'none' })
  try {
    const scale = Math.min(1, o.maxSide / Math.max(bmp.width, bmp.height))
    const width = Math.max(1, Math.round(bmp.width * scale))
    const height = Math.max(1, Math.round(bmp.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (ctx === null) return null
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, width, height)
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', o.quality))
    // let the WebView free the pixels at once (a 2048 px canvas holds 16 MB)
    canvas.width = 0
    canvas.height = 0
    return out === null ? null : { data: out, width, height }
  } finally {
    bmp.close()
  }
}

/** Bytes as a Blob of type image/jpeg (preparePhoto's toData). */
export const jpegBlob = (bytes: Uint8Array): Blob => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })
