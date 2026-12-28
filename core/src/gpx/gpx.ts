/** What a waypoint needs of a place. The caller has already worked out the words (layer name, access label). */
export interface GpxPlace {
  id: string
  name: string
  lat5: number
  lon5: number
  layerName: string
  /** The type: `kindOf` for the place. Left out, the layer name is used. */
  kind?: string | null
  place?: string | null
  about?: string | null
  note?: string | null
  grid?: string | null
  /** The access words for the place, from the text catalogue. */
  accessLabel?: string | null
  /** The person's visit, `YYYY-MM-DD`. */
  visitedOn?: string | null
}

export interface GpxOptions {
  /** The file's name and creator, "Interesting Rocks". */
  title: string
  /** The public site's address; each waypoint links to `<siteUrl>#<id>` (BUG-017). */
  siteUrl: string
  /**
   * The credits of the layers in the file, one line each ("Milestones: © …"). They go with the places wherever the file
   * goes, as the licences of the data and the Milestone Society's permission ask.
   */
  credits?: readonly string[]
  /** The time the file is made, epoch milliseconds from the clock. */
  nowMs: number
  /** The two labels written into descriptions. They are file content, not screen text. */
  labels?: { gridRef: string; visited: string }
}

const DEFAULT_LABELS = { gridRef: 'Grid ref', visited: 'Visited' }

// What XML 1.0 cannot hold: C0 controls except tab, new line and carriage return, the two non-characters, and a
// surrogate that is not half of a pair.
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

export function stripInvalidXml(s: string): string {
  return s.replace(INVALID_XML, '')
}

const esc = (v: string): string =>
  stripInvalidXml(String(v)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const degrees = (v: number): string => String(v / 100_000)

/**
 * GPX 1.1 with one named waypoint per place, as the website writes it (WEB-100), except that links go to the public
 * site, control characters are removed and the type is the kind (BUG-017). Pass the whole match set of the list, not a page of it.
 */
export function buildGpx(places: readonly GpxPlace[], o: GpxOptions): string {
  const labels = o.labels ?? DEFAULT_LABELS
  const base = o.siteUrl.replace(/#.*$/, '')
  const wpts = places
    .map((s) => {
      const desc = [
        s.layerName,
        s.place,
        s.about,
        s.note,
        s.grid && `${labels.gridRef} ${s.grid}`,
        s.accessLabel,
        s.visitedOn && `${labels.visited} ${s.visitedOn}`,
      ]
        .filter(Boolean)
        .join('. ')
      return `  <wpt lat="${degrees(s.lat5)}" lon="${degrees(s.lon5)}">
    <name>${esc(s.name)}</name>
    <desc>${esc(desc)}</desc>
    <link href="${esc(`${base}#${s.id}`)}"><text>${esc(s.name)}</text></link>
    <type>${esc(s.kind || s.layerName)}</type>
  </wpt>`
    })
    .join('\n')
  const credits = o.credits?.length ? `\n    <desc>${esc(o.credits.join('\n'))}</desc>` : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="${esc(o.title)}" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(o.title)}</name>${credits}
    <link href="${esc(base)}"><text>${esc(o.title)}</text></link>
    <time>${new Date(o.nowMs).toISOString()}</time>
  </metadata>
${wpts}
</gpx>
`
}

/** The file name: the wishlist is `want-to-visit.gpx`, every other list `interesting-rocks.gpx` (WEB-100). */
export function gpxFileName(wantedOnly: boolean): string {
  return wantedOnly ? 'want-to-visit.gpx' : 'interesting-rocks.gpx'
}
