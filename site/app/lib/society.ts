// The Milestone Society's credit. The Society let us use its milestone database on 18 December 2026 on four
// conditions: its copyright is credited, its website is linked, the use is non-profit, and the revision date of the
// data is shown. Its logo is shown under its logo policy (rev 3, May 2026): next to the words "The Milestone Society"
// (point 6), black on white (point 7, so it keeps a white ground in dark mode) and with its web address (point 8).
import type { Layer } from '~/lib/layers'

export const SOCIETY = {
  name: 'The Milestone Society',
  url: 'https://www.milestonesociety.co.uk/',
  shortUrl: 'milestonesociety.co.uk',
  logo: '/images/milestone-society-logo.png',
  charity: '1105688',
}

/** Whether a place's record came from the Society's database (its id is "mss-" and the Society's national id). */
export const fromSociety = (id: string): boolean => id.startsWith('mss-')

/** The Society's own id for a record, near enough as it writes it: "CH_CHWA03" from "mss-ch_chwa03", "AG_NN0521V" from a
 *  fingerpost's "mss-fp-ag_nn0521v", and "BOL-08¼" from a canal milepost's "mss-cn-bol-08q" (ids spell the fractions
 *  q, h and t, and the eighths 1e, 3e, 5e and 7e). The app has the same rule in core/src/places/society.ts. */
export function societyId(id: string): string {
  const m = /^mss-(?:([a-z]{2})-)?(.+)$/.exec(id)
  if (!m) return ''
  let rest = m[2] as string
  if (m[1] === 'cn') rest = rest.replace(/(\d)([qht]|[1357]e)$/, (_, d: string, f: string) => d + ({ q: '¼', h: '½', t: '¾', '1e': '⅛', '3e': '⅜', '5e': '⅝', '7e': '⅞' } as Record<string, string>)[f])
  return rest.toUpperCase()
}

/** A layer's credit without the Society's sentence, for places that did not come from the Society. */
export const withoutSociety = (attribution: string): string => attribution.replace(/Milestone data © The Milestone Society[^)]*\)\.\s*/, '')

/** "between 22 September 2026 and 17 November 2026", from the milestones layer's credit, which the build fills in. */
export const societyRevised = (layer: Pick<Layer, 'attribution'> | undefined): string =>
  /spreadsheets revised ([^)]+)\)/.exec(layer?.attribution ?? '')?.[1] ?? ''
