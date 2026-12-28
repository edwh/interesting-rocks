import type { AppLifePort, Cancel } from '@rocks/core/ports'
import { placeShareUrl, siteMapUrl } from '@rocks/core/links'
import { isPlaceId } from '@rocks/core/places'

/** "#mss-ch_chwa03": a place's id after the #. */
const placeOf = (fragment: string): string | undefined => (fragment.startsWith('#') && isPlaceId(fragment.slice(1)) ? fragment.slice(1) : undefined)

/**
 * The page's own life. `visibilitychange` is foreground and background; Back never fires (the browser has its own);
 * the launch link is the page's URL fragment `#<place id>` (WEB-110), given in the website's form so parseLink reads
 * it. `launchFragment` is taken once at start-up, before the router rewrites the hash. `launchUrl` is the test seam's
 * (testhooks.ts): the link a browser test says the app was started with, as the phone's system would hand one over;
 * when given it wins.
 */
export function createBrowserAppLife(
  o: { version: string; build: number; websiteUrl: string; launchFragment?: string; launchUrl?: string },
  doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> = globalThis.document,
): AppLifePort {
  const visibility = (wantVisible: boolean) => (cb: () => void): Cancel => {
    const h = (): void => {
      if ((doc.visibilityState === 'visible') === wantVisible) cb()
    }
    doc.addEventListener('visibilitychange', h)
    return () => doc.removeEventListener('visibilitychange', h)
  }
  const frag = placeOf(o.launchFragment ?? '')
  return {
    onForeground: visibility(true),
    onBackground: visibility(false),
    onBack: () => () => undefined,
    onUrlOpen: () => () => undefined,
    async launchUrl(): Promise<string | null> {
      if (o.launchUrl !== undefined) return o.launchUrl === '' ? null : o.launchUrl
      return frag ? placeShareUrl(siteMapUrl(o.websiteUrl), frag) : null
    },
    async minimize(): Promise<void> {
      // a browser tab cannot be sent to the background
    },
    async info() {
      return { version: o.version, build: o.build, platform: 'web' as const }
    },
  }
}
