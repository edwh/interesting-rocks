// Where a place's facts came from, as links to the source records, and the licence links of photos.
// The wording and the links are those of the full map (js/modal.js), so a source is credited the same way in both.
export interface SourceLink {
  label: string
  href: string
  n: number
}

const SOURCES: [RegExp, (m: RegExpMatchArray) => [string, string]][] = [
  [/wikidata (Q\d+)/g, (m) => [`Wikidata ${m[1]}`, `https://www.wikidata.org/wiki/${m[1]}`]],
  [/osm (node|way|relation) (\d+)/g, (m) => ['OpenStreetMap', `https://www.openstreetmap.org/${m[1]}/${m[2]}`]],
  [/commons (File:[^+;]+?\.(?:jpe?g|png|tiff?|gif))/gi, (m) => ['Wikimedia Commons', `https://commons.wikimedia.org/wiki/${encodeURIComponent((m[1] as string).trim().replace(/ /g, '_'))}`]],
  [/geograph (\d+)/g, (m) => ['Geograph', `https://www.geograph.org.uk/photo/${m[1]}`]],
  [/openplaques (\d+)/g, (m) => ['Open Plaques', `https://openplaques.org/plaques/${m[1]}`]],
  [/mss (\w+)/g, (m) => [`Milestone Society record ${(m[1] as string).toUpperCase()}`, 'https://www.milestonesociety.co.uk/']],
  [/nhle (\d+)/g, (m) => [`Historic England list entry ${m[1]}`, `https://historicengland.org.uk/listing/the-list/list-entry/${m[1]}`]],
  [/hes (LB\d+)/g, (m) => [`Historic Environment Scotland ${m[1]}`, `https://portal.historicenvironment.scot/designation/${m[1]}`]],
  [/cadw (\d+)/g, (m) => [`Cadw record ${m[1]}`, `https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=${m[1]}`]],
  [/gcr ([\d/]+|scotland|wales)/g, (m) => [/\d/.test(m[1] as string) ? `Geological Conservation Review site ${(m[1] as string).replace(/\//g, ', ')}` : 'Geological Conservation Review', '']],
  [/lpo ([^;]+)/g, (m) => [`Limestone Pavement Order ${(m[1] as string).trim()}`, '']],
]

export function sourceLinks(s: { id: string; src?: string; wikidata?: string }): SourceLink[] {
  // Compact layers drop src because the id carries it.
  let src = s.src || ''
  if (!src) {
    let m: RegExpExecArray | null
    if ((m = /^nhle-(\d+)$/.exec(s.id))) src = `nhle ${m[1]}`
    else if ((m = /^hes-lb(\d+)$/.exec(s.id))) src = `hes LB${m[1]}`
    else if ((m = /^cadw-(\d+)$/.exec(s.id))) src = `cadw ${m[1]}`
    else if ((m = /^op-(\d+)$/.exec(s.id))) src = `openplaques ${m[1]}`
    else if ((m = /^osm-([nwr])(\d+)$/.exec(s.id))) src = `osm ${({ n: 'node', w: 'way', r: 'relation' } as Record<string, string>)[m[1] as string]} ${m[2]}`
    else if ((m = /^wd-(q\d+)$/.exec(s.id))) src = `wikidata ${(m[1] as string).toUpperCase()}`
    else if ((m = /^mss-(\w+?)(?:-\d+)?$/.exec(s.id))) src = `mss ${m[1]}`
  }
  if (s.wikidata && !src.includes(s.wikidata)) src += `; wikidata ${s.wikidata}`
  const refs = new Map<string, SourceLink>()
  for (const [re, make] of SOURCES) {
    for (const m of src.matchAll(re)) {
      const [label, href] = make(m)
      const r = refs.get(label)
      if (r) r.n++
      else refs.set(label, { label, href, n: 1 })
    }
  }
  if (!refs.size && src) {
    const label = /^hand$/.test(src) ? 'Added by the makers of this map' : src.replace(/ \(official list\)$/, '')
    refs.set(label, { label, href: '', n: 1 })
  }
  return [...refs.values()]
}

/** Whether an address from the data may be a link: https only. Photo pages come from data anyone can edit, and a
 *  javascript: address in an href would run when clicked (review 3, WS-01). */
export const httpsOnly = (u: string | undefined): boolean => /^https:\/\//i.test(u || '')

/** A photo's licence name linked to the licence itself, or '' when there is no page for it. */
export function licenceUrl(l: string | undefined): string {
  const cc = /^CC BY(-SA)? (\d\.\d)(?: ([a-z]{2}))?$/i.exec(l || '')
  if (cc) return `https://creativecommons.org/licenses/by${cc[1] ? '-sa' : ''}/${cc[2]}/${cc[3] ? (cc[3] as string).toLowerCase() + '/' : ''}`
  if (/^CC0/i.test(l || '')) return 'https://creativecommons.org/publicdomain/zero/1.0/'
  if (/^(Public domain|PD)/i.test(l || '')) return 'https://creativecommons.org/publicdomain/mark/1.0/'
  return ''
}
