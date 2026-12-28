import { describe, expect, it } from 'vitest'
import type { ShareVisitRequest } from '@rocks/core/api'
import { PHOTO_WAIT_MS, visitLink } from './visitLink'
import type { VisitLinkDeps, VisitToShare } from './visitLink'

const URL_OF = 'https://interesting-rocks.org/visit/AAAAAAAAAAAAAAAAAAAAAA'
const VISIT: VisitToShare = { placeId: 'wd-q123', day: '2026-12-28', photo: null, comment: null }

/** A phone whose photo goes through `states`, one a look, and a server that gives an address. */
function phone(o: { states?: (string | null)[]; signedIn?: boolean; online?: boolean; answer?: () => Promise<{ key: string; url: string }> } = {}) {
  const asked: ShareVisitRequest[] = []
  const steps: string[] = []
  const world = { now: 0, online: o.online ?? true, sends: 0, looks: 0, gone: false }
  const states = o.states ?? ['sent']
  const deps: VisitLinkDeps = {
    signedIn: () => o.signedIn ?? true,
    online: () => world.online,
    api: { visits: { share: async (r) => (asked.push(r), o.answer ? o.answer() : { key: 'k', url: URL_OF }) } },
    photos: {
      one: async () => {
        const state = states[Math.min(world.looks++, states.length - 1)]!
        return state === null ? null : { state }
      },
    },
    send: () => void world.sends++,
    now: () => world.now,
    sleep: async (ms) => void (world.now += ms),
    onStep: (s) => void steps.push(s),
    gone: () => world.gone,
  }
  return { deps, asked, steps, world }
}

describe('the address of the page of a visit (ux.md S-29, api.md E54)', () => {
  it('AU-SHARE-07 it names the visit, and the photo and the comment by the phone\'s own ids; none of the words or the name are sent [REQ-09][REQ-22]', async () => {
    const p = phone()
    expect(await visitLink(p.deps, { ...VISIT, photo: 'p-1', comment: 'c-1' })).toEqual({ url: URL_OF })
    expect(await visitLink(p.deps, VISIT)).toEqual({ url: URL_OF })
    expect(p.asked).toEqual([{ placeId: 'wd-q123', day: '2026-12-28', photo: 'p-1', comment: 'c-1' }, { placeId: 'wd-q123', day: '2026-12-28' }])
    expect([p.steps, p.world.sends]).toEqual([['link', 'link'], 0])
  })

  it('AU-SHARE-08 a photo still on the phone is sent first, because the preview is read as soon as the link is pasted [REQ-22]', async () => {
    const p = phone({ states: ['waiting', 'sending', 'sending', 'sent'] })
    expect(await visitLink(p.deps, { ...VISIT, photo: 'p-1' })).toEqual({ url: URL_OF })
    expect([p.steps, p.world.sends, p.world.now]).toEqual([['photo', 'link'], 1, 1500])
  })

  it('AU-SHARE-09 with no page to be had it says why, and never waits for ever: signed out, no connection, a photo refused, gone, too slow or cut off, the screen closed, the server without the place or silent [REQ-09]', async () => {
    const photo = { ...VISIT, photo: 'p-1' }
    expect(await visitLink(phone({ signedIn: false }).deps, VISIT)).toEqual({ why: 'signedout' })
    expect(await visitLink({ ...phone().deps, api: null }, VISIT)).toEqual({ why: 'signedout' })
    expect(await visitLink(phone({ online: false }).deps, VISIT)).toEqual({ why: 'offline' })
    for (const states of [['waiting', 'failed'], [null], ['waiting']]) {
      const p = phone({ states })
      expect(await visitLink(p.deps, photo), String(states)).toEqual({ why: 'photo' })
      expect(p.asked).toEqual([])
      expect(p.world.now).toBeLessThanOrEqual(PHOTO_WAIT_MS + 500)
    }
    const cut = phone({ states: ['waiting'] })
    cut.deps.sleep = async () => void (cut.world.online = false)
    expect(await visitLink(cut.deps, photo)).toEqual({ why: 'photo' })
    const left = phone({ states: ['waiting'] })
    left.deps.sleep = async () => void (left.world.gone = true)
    expect(await visitLink(left.deps, photo)).toEqual({ why: 'photo' })
    expect(await visitLink(phone({ answer: async () => Promise.reject(new Error('404')) }).deps, VISIT)).toEqual({ why: 'failed' })
    expect(await visitLink(phone({ answer: async () => ({ key: 'k', url: 'javascript:alert(1)' }) }).deps, VISIT)).toEqual({ why: 'failed' })
  })
})
