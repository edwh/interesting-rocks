/**
 * The Milestone Society's credit. The Society let us use its milestone database, on the website and in the app, on 18 December
 * 2026 on four conditions: its copyright is credited, its website is linked, the use is non-profit, and the revision date of
 * the data is shown. Its logo is shown under its logo policy (rev 3, May 2026): next to the words "The Milestone Society"
 * (point 6), black on white (point 7, so it keeps a white ground in dark mode) and with its web address (point 8).
 * The website has the same rules in site/app/lib/society.ts.
 */
export const SOCIETY = {
  name: 'The Milestone Society',
  url: 'https://www.milestonesociety.co.uk/',
  shortUrl: 'milestonesociety.co.uk',
  charity: '1105688',
} as const

/** Whether a place's record came from the Society's database (its id is "mss-" and the Society's own number). */
export const fromSociety = (id: string): boolean => id.startsWith('mss-')

const FRACTIONS: Record<string, string> = { q: '¼', h: '½', t: '¾', '1e': '⅛', '3e': '⅜', '5e': '⅝', '7e': '⅞' }

/**
 * The Society's own number for a record, near enough as it writes it: "CH_CHWA03" from "mss-ch_chwa03", "AG_NN0521V" from a
 * fingerpost's "mss-fp-ag_nn0521v", and "BOL-08¼" from a canal milepost's "mss-cn-bol-08q" (scripts/build-layers.mjs, stableId).
 */
export function societyId(id: string): string {
  const m = /^mss-(?:([a-z]{2})-)?(.+)$/.exec(id)
  if (!m) return ''
  let rest = m[2] as string
  if (m[1] === 'cn') rest = rest.replace(/(\d)([qht]|[1357]e)$/, (_, d: string, f: string) => d + (FRACTIONS[f] ?? f))
  return rest.toUpperCase()
}

/** A layer's credit without the Society's sentence, for its places that did not come from the Society. */
export const withoutSociety = (attribution: string): string => attribution.replace(/Milestone data © The Milestone Society[^)]*\)\.\s*/, '')

/** Whether a layer's credit names the Society's copyright, which the data build writes only when its records are in. */
export const creditsSociety = (attribution: string): boolean => attribution.includes('© The Milestone Society')

/** "between 1 September 2024 and 17 November 2026", from a layer's credit, which the data build fills in; '' when it has none. */
export const societyRevised = (attribution: string): string => /spreadsheets revised ([^)]+)\)/.exec(attribution)?.[1] ?? ''
