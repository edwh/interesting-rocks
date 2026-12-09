// The advertisements port (REQ-18, decisions.md I-21 item 2): the owner's own list, ads.json, fetched from the data
// address and kept on the phone. Choosing what the slot shows is core's (core/src/ads/choose.ts); this port only
// fetches and keeps. A network banner (I-21 item 1), when one is fitted, is another source beside this one, not a
// change to it.
import type { KeptAdList } from '../ads/types'

/** Where the list is published: beside the data files. */
export const ADS_FILE = 'ads.json'

/** How a fetch ended. */
export type AdsRefresh =
  /** A list was read: its good entries are kept (possibly none). */
  | { kind: 'updated'; list: KeptAdList; dropped: number }
  /** The data address has no list (404 or 410): the kept list is removed, so the slot shows the placeholder. */
  | { kind: 'none' }
  /** No answer, a server error, or a list that could not be read: the kept list stays as it was. */
  | { kind: 'failed'; reason: string }
  /** No data address is set in this copy of the app: nothing was asked. */
  | { kind: 'not_configured' }

export interface AdsPort {
  /** The last good list kept on the phone, or null. Never rejects. */
  kept(): Promise<KeptAdList | null>
  /** Fetches the list from the data address now and keeps it when it is good. Never rejects. */
  refresh(): Promise<AdsRefresh>
  /** When a fetch was last tried, whatever came of it (epoch ms), or null when never. Never rejects. */
  lastFetchAt(): Promise<number | null>
}
