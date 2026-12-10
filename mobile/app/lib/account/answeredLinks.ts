// The sign-in links the server has already answered on this phone (decision I-39). A sign-in link works once, but the
// system can hand the same one to the app again: Android gives a link that STARTED the app to every later start of
// it, until the app is swiped away (seen on the emulator, 10 December 2026: the app came up on "Sign in" with "That
// sign-in link has expired or has already been used" each time its process had been reclaimed); and an iPhone gives a
// launch link both as the launch link and as an event. So a link that has had its answer is remembered here, and the
// link opener (lib/boot/links.ts) lets it pass in silence. What is kept is a digest of the link's token, never the
// token, in the phone's settings store; only the newest few, since a link is good for 15 minutes.
import type { Prefs } from '@rocks/core/ports'
import { sha256Hex } from '@rocks/core/reports'

export const ANSWERED_LINKS_KEY = 'ir.signin.answered'
export const ANSWERED_LINKS_KEPT = 8

export interface AnsweredLinks {
  has(token: string): Promise<boolean>
  add(token: string): Promise<void>
}

export function createAnsweredLinks(d: { prefs: Pick<Prefs, 'get' | 'set'> }): AnsweredLinks {
  const digest = (token: string): string => sha256Hex(`signin-link:${token}`)
  const read = async (): Promise<string[]> => {
    const v = await d.prefs.get<unknown>(ANSWERED_LINKS_KEY, [])
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  }
  return {
    async has(token) {
      return (await read()).includes(digest(token))
    },
    async add(token) {
      const one = digest(token)
      const rest = (await read()).filter((x) => x !== one)
      await d.prefs.set(ANSWERED_LINKS_KEY, [...rest, one].slice(-ANSWERED_LINKS_KEPT))
    },
  }
}
