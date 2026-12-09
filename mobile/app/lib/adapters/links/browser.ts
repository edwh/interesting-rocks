import type { AppLog, LinksPort } from '@rocks/core/ports'
import { isOpenable, osmDirectionsUrl } from './urls'

/** window.open in a new tab without an opener; directions open OpenStreetMap. */
export function createBrowserLinks(log: Pick<AppLog, 'warn'>, win: Pick<Window, 'open'> = globalThis.window): LinksPort {
  const open = async (url: string): Promise<void> => {
    if (!isOpenable(url)) {
      log.warn('links', 'refused to open an address', { scheme: url.split(':')[0]?.slice(0, 12) ?? '' })
      return
    }
    win.open(url, '_blank', 'noopener')
  }
  return {
    openExternal: open,
    directions: (p) => open(osmDirectionsUrl(p)),
  }
}
