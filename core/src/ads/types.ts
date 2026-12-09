// The advertisement slot's values (requirements REQ-18 and reading 11, decisions.md I-21). An advertisement here is one
// entry of the owner's own list, ads.json, published beside the data files; nothing about the person takes part in
// choosing it. The slot shows exactly one SlotFill: an advertisement or the placeholder. A later source (the network
// banner of I-21 item 1) adds its own kind to SlotFill and its own SlotSource; nothing else changes.

/** One advertisement, as read from the list and checked by parseAdList. */
export interface Ad {
  /** Short plain text, unique in the list. */
  id: string
  /** Who is advertising: shown beside the label "Advertisement". */
  advertiser: string
  /** 1 to 60 characters. */
  title: string
  /** At most 90 characters; absent when the entry has none. */
  text?: string
  /** The advertiser's page: https only. Opened exactly as written, with nothing added. */
  url: string
  /** A picture: a path relative to the data address (never another host), absent when there is none. */
  image?: string
  /** First day shown, YYYY-MM-DD, the phone's local day. */
  from?: string
  /** Last day shown, YYYY-MM-DD, inclusive. */
  until?: string
}

/**
 * What the slot shows: the advertising network's banner (I-21 item 1, decision I-38; drawn natively over the slot, so
 * the slot itself shows nothing under it), an advertisement from the owner's list, or the quiet placeholder.
 */
export type SlotFill = { kind: 'network' } | { kind: 'ad'; source: 'list'; ad: Ad } | { kind: 'placeholder' }

export const PLACEHOLDER: SlotFill = Object.freeze({ kind: 'placeholder' }) as SlotFill

/** The list as kept on the phone: the good entries of the last list fetched, and when it was fetched. */
export interface KeptAdList {
  ads: Ad[]
  /** Epoch ms of the fetch that brought it. */
  fetchedAt: number
}
