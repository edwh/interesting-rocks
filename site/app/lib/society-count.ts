// How many places come from the Milestone Society's records, counted by scripts/prepare-data.mjs. None in a build from
// the repository's own data, which never holds the Society's records; the pages then leave out what depends on them.
// Apart from lib/society.ts so that the tests can load that file on its own.
import societyCountJson from '~/generated/society-count.json'

export const SOCIETY_COUNT = (societyCountJson as { count: number }).count
