// The owner's list of advertisements (REQ-18, decisions.md I-21 item 2): ads.json at the data address, fetched through
// the HTTP port and kept in preferences. The same code serves the phone and the browser build: the difference is under
// the HTTP port. On the phone that port is the native HTTP call (architecture D-ARCH-05), so the list never comes from
// the web view's cache. Nothing about the person is sent: a plain GET with no headers of ours.
import { ADS_FILE, TransportError } from '@rocks/core/ports'
import type { AdsPort, AdsRefresh, AppLog, Clock, HttpPort, Prefs } from '@rocks/core/ports'
import { parseAdList, readAd } from '@rocks/core/ads'
import type { Ad, KeptAdList } from '@rocks/core/ads'

/** The last good list. */
export const ADS_KEPT_KEY = 'ir.ads.list.v1'
/** When a fetch was last tried. */
export const ADS_TRIED_KEY = 'ir.ads.tried.v1'
export const ADS_TIMEOUT_MS = 15_000

export interface ListAdsDeps {
  http: HttpPort
  prefs: Prefs
  clock: Pick<Clock, 'now'>
  /** The data address (ends in "/"), or '' when none is set. Read at each fetch. */
  dataUrl: () => string
  log: Pick<AppLog, 'info' | 'warn'>
}

/** Reads what preferences hold; anything that is not a kept list of good entries counts as none. */
function readKept(v: unknown): KeptAdList | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as { ads?: unknown; fetchedAt?: unknown }
  if (!Array.isArray(o.ads) || typeof o.fetchedAt !== 'number') return null
  const ads = o.ads.map(readAd).filter((a): a is Ad => typeof a !== 'string')
  return { ads, fetchedAt: o.fetchedAt }
}

export function createListAds(d: ListAdsDeps): AdsPort {
  async function tried(): Promise<void> {
    try {
      await d.prefs.set(ADS_TRIED_KEY, d.clock.now())
    } catch {
      // a preference that cannot be written makes the next check come sooner, nothing worse
    }
  }

  return {
    async kept() {
      try {
        return readKept(await d.prefs.get<unknown>(ADS_KEPT_KEY, null))
      } catch {
        return null
      }
    },

    async lastFetchAt() {
      try {
        const v = await d.prefs.get<unknown>(ADS_TRIED_KEY, null)
        return typeof v === 'number' ? v : null
      } catch {
        return null
      }
    },

    async refresh(): Promise<AdsRefresh> {
      const base = d.dataUrl()
      if (base === '') return { kind: 'not_configured' }
      const url = (base.endsWith('/') ? base : `${base}/`) + ADS_FILE
      await tried()
      let status: number
      let text: string
      try {
        const r = await d.http.request({ method: 'GET', url, timeoutMs: ADS_TIMEOUT_MS })
        status = r.status
        text = r.text
      } catch (e) {
        const reason = e instanceof TransportError ? e.kind : 'unreachable'
        d.log.info('ads', 'the list of advertisements could not be fetched', { reason })
        return { kind: 'failed', reason }
      }
      if (status === 404 || status === 410) {
        try {
          await d.prefs.remove(ADS_KEPT_KEY)
        } catch {
          // the kept list stays; the next fetch tries again
        }
        return { kind: 'none' }
      }
      if (status !== 200) {
        d.log.info('ads', 'the list of advertisements was not given', { status })
        return { kind: 'failed', reason: `status ${status}` }
      }
      const parsed = parseAdList(text)
      if (!parsed.ok) {
        d.log.warn('ads', 'the list of advertisements could not be read', { reason: parsed.reason })
        return { kind: 'failed', reason: parsed.reason }
      }
      if (parsed.dropped.length > 0 || parsed.ignored > 0) {
        d.log.warn('ads', 'entries of the list of advertisements were left out', {
          dropped: parsed.dropped.map((x) => `${x.index}:${x.reason}`).join(' '),
          ignored: parsed.ignored,
        })
      }
      const list: KeptAdList = { ads: parsed.ads, fetchedAt: d.clock.now() }
      try {
        await d.prefs.set(ADS_KEPT_KEY, list)
      } catch {
        // shown this run all the same; kept next time
      }
      return { kind: 'updated', list, dropped: parsed.dropped.length }
    },
  }
}
