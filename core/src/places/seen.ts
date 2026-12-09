import { isStaleYear } from './dates'

export interface SeenInput {
  /** The data's date of latest evidence: `YYYY-MM-DD`, `YYYY-MM` or `YYYY`. */
  seen: string | null
  /** `photo` or `osm <type> <id>`. */
  seenBy: string | null
  photos: readonly { date?: string | null; artist: string; page: string }[]
  /** The person's own visit, `YYYY-MM-DD`. */
  visitedOn: string | null
  /** This year, from the clock (an argument, so the rule can be tested). */
  currentYear: number
}

/** The "Last seen" row as data. The words are the catalogue's `seen.*` keys; dates are formatted by the caller. */
export type LastSeen =
  | { kind: 'you'; date: string; stale: boolean }
  | { kind: 'photo'; date: string; who: string | null; photoPage: string | null; stale: boolean }
  | { kind: 'osm'; date: string; osmType: string; osmId: string; href: string; stale: boolean }
  | { kind: 'none'; stale: boolean }

type WithoutStale<T> = T extends unknown ? Omit<T, 'stale'> : never

const PHOTO_BY = /^(photo(graph)?\s+by|photo:)\s*/i

/**
 * Evidence newest first (WEB-075, mirrors `lastSeen` in `js/modal.js`): the person's own visit when there is no
 * data date or it is the same day or later (compared as text, as the website does); else a dated photo; else an
 * OpenStreetMap survey; else none. Old evidence, more than ten calendar years behind `currentYear`, is stale.
 */
export function lastSeen(i: SeenInput): LastSeen {
  const mine = i.visitedOn ? i.visitedOn.slice(0, 10) : null
  let when = i.seen
  let out: WithoutStale<LastSeen>
  if (mine && (!when || mine >= when)) {
    when = mine
    out = { kind: 'you', date: mine }
  } else if (when && i.seenBy === 'photo') {
    const p = i.photos.find((x) => x.date === when)
    const who = p ? p.artist.replace(PHOTO_BY, '').trim() : ''
    out = { kind: 'photo', date: when, who: who || null, photoPage: p ? p.page : null }
  } else if (when && i.seenBy) {
    const m = /^osm (node|way|relation) (\d+)$/.exec(i.seenBy)
    out = m
      ? { kind: 'osm', date: when, osmType: m[1] as string, osmId: m[2] as string, href: `https://www.openstreetmap.org/${m[1]}/${m[2]}` }
      : { kind: 'none' }
  } else {
    out = { kind: 'none' }
  }
  return { ...out, stale: when ? isStaleYear(when, i.currentYear) : false } as LastSeen
}
