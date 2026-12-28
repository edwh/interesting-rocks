// The address of the page of a visit, which is what Share gives to other people (ux.md S-29, api.md E54; Edward, 28 December
// 2026: "it is a share of my visit not a share of the item"). The page leads with the person's photo, and Facebook and the
// like read its preview the moment the link is pasted, so a photo still on the phone is sent first. When the page cannot be
// had (signed out, no connection, the photo not away in time, a place the server has no page for) the caller shares the
// place's own page, as before.
import type { MyPhotoRow } from '@rocks/core/ports'
import type { ServerApi } from '@rocks/core/server'

/** How long the chosen photo may take to be sent before the visit is shared without its page. */
export const PHOTO_WAIT_MS = 45_000
const LOOK_AGAIN_MS = 500

export interface VisitLinkDeps {
  signedIn: () => boolean
  online: () => boolean
  api: Pick<ServerApi, 'visits'> | null
  photos: { one(clientId: string): Promise<Pick<MyPhotoRow, 'state'> | null> } | null
  /** Asks for a run of the sending now. */
  send: () => void
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** What is being waited for, for the button's words. */
  onStep?: (step: 'photo' | 'link') => void
  /** The screen has closed: stop waiting. */
  gone?: () => boolean
}
export interface VisitToShare {
  placeId: string
  /** The day visited. */
  day: string
  photo: string | null
  comment: string | null
}

/** The address, or why there is none. A server's refusal or silence is `failed`, never an error thrown. */
export async function visitLink(d: VisitLinkDeps, v: VisitToShare): Promise<{ url: string } | { why: 'signedout' | 'offline' | 'photo' | 'failed' }> {
  if (!d.signedIn() || d.api === null) return { why: 'signedout' }
  if (!d.online()) return { why: 'offline' }
  if (v.photo !== null && !(await photoSent(d, v.photo))) return { why: 'photo' }
  d.onStep?.('link')
  try {
    const r = await d.api.visits.share({ placeId: v.placeId, day: v.day, ...(v.photo !== null ? { photo: v.photo } : {}), ...(v.comment !== null ? { comment: v.comment } : {}) })
    return typeof r.url === 'string' && /^https?:\/\//.test(r.url) ? { url: r.url } : { why: 'failed' }
  } catch {
    return { why: 'failed' }
  }
}

async function photoSent(d: VisitLinkDeps, clientId: string): Promise<boolean> {
  const until = d.now() + PHOTO_WAIT_MS
  let asked = false
  for (;;) {
    const row = d.photos === null ? null : await d.photos.one(clientId)
    if (row === null || row.state === 'failed') return false
    if (row.state === 'sent') return true
    if (!asked) {
      asked = true
      d.onStep?.('photo')
      d.send()
    }
    if (d.now() >= until || !d.online() || d.gone?.() === true) return false
    await d.sleep(LOOK_AGAIN_MS)
  }
}
