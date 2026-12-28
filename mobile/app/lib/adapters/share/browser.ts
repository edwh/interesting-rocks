import type { SharePort } from '@rocks/core/ports'

/** navigator.share, else the link goes to the clipboard and the answer is `unsupported` so the caller can say so. */
export function createBrowserShare(nav: Navigator = globalThis.navigator): SharePort {
  return {
    async share({ picture, ...o }): Promise<'shared' | 'cancelled' | 'unsupported'> {
      if (typeof nav?.share === 'function') {
        try {
          const files = picture === undefined ? [] : [new File([await picture.arrayBuffer()], 'interesting-rocks.jpg', { type: 'image/jpeg' })]
          await nav.share(files.length > 0 && nav.canShare?.({ files }) === true ? { ...o, files } : o)
          return 'shared'
        } catch (e) {
          return e instanceof DOMException && e.name === 'AbortError' ? 'cancelled' : 'unsupported'
        }
      }
      try {
        await nav?.clipboard?.writeText(o.url ?? o.text ?? '')
      } catch {
        // no clipboard either
      }
      return 'unsupported'
    },
  }
}
