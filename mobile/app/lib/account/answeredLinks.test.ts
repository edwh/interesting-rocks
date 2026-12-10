import { describe, expect, it } from 'vitest'
import { MemoryPrefs } from '@rocks/core/ports/fakes'
import { ANSWERED_LINKS_KEY, ANSWERED_LINKS_KEPT, createAnsweredLinks } from './answeredLinks'

const TOKEN = 'abcdefghijklmnop1234'

describe('sign-in links the server has answered on this phone', () => {
  it('AU-LINK-13 an answered link is known again after a restart, and what is kept is a digest, never the link [REQ-07]', async () => {
    const prefs = new MemoryPrefs()
    const first = createAnsweredLinks({ prefs })
    expect(await first.has(TOKEN)).toBe(false)
    await first.add(TOKEN)
    expect(await first.has(TOKEN)).toBe(true)
    expect(await first.has(`${TOKEN}x`)).toBe(false)
    // a restart: another instance over the same settings store
    expect(await createAnsweredLinks({ prefs }).has(TOKEN)).toBe(true)
    const kept = await prefs.get<unknown>(ANSWERED_LINKS_KEY, null)
    expect(JSON.stringify(kept)).not.toContain(TOKEN)
    expect(kept).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)])
  })

  it('AU-LINK-13b only the newest few are kept, an answered link added twice is kept once, and a spoilt record reads as empty [REQ-07]', async () => {
    const prefs = new MemoryPrefs()
    const links = createAnsweredLinks({ prefs })
    for (let i = 0; i < ANSWERED_LINKS_KEPT + 3; i++) await links.add(`${TOKEN}${i}`)
    await links.add(`${TOKEN}${ANSWERED_LINKS_KEPT + 2}`)
    expect(await prefs.get<string[]>(ANSWERED_LINKS_KEY, [])).toHaveLength(ANSWERED_LINKS_KEPT)
    expect(await links.has(`${TOKEN}0`)).toBe(false) // the oldest have gone
    expect(await links.has(`${TOKEN}${ANSWERED_LINKS_KEPT + 2}`)).toBe(true)
    await prefs.set(ANSWERED_LINKS_KEY, { not: 'a list' })
    expect(await links.has(TOKEN)).toBe(false)
    await links.add(TOKEN)
    expect(await links.has(TOKEN)).toBe(true)
  })
})
