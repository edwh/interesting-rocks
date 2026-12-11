/** One entry of the card's Source row. The words are the catalogue's `key` (`src.<name>`) with `{id}`. */
export interface SourceRef {
  /** Catalogue key, or null when `text` is shown as it is. */
  key: string | null
  /** The `{id}` for the key, where its words take one. */
  id?: string
  text?: string
  href: string | null
  /** How many times it came up: "OpenStreetMap (2)". */
  n: number
}

type Make = (m: RegExpMatchArray) => Omit<SourceRef, 'n'>

const SOURCES: [RegExp, Make][] = [
  [/wikidata (Q\d+)/g, (m) => ({ key: 'src.wikidata', id: m[1] as string, href: `https://www.wikidata.org/wiki/${m[1]}` })],
  [/osm (node|way|relation) (\d+)/g, (m) => ({ key: 'src.osm', href: `https://www.openstreetmap.org/${m[1]}/${m[2]}` })],
  [
    /commons (File:[^+;]+?\.(?:jpe?g|png|tiff?|gif))/gi,
    (m) => ({ key: 'src.commons', href: `https://commons.wikimedia.org/wiki/${encodeURIComponent((m[1] as string).trim().replace(/ /g, '_'))}` }),
  ],
  [/geograph (\d+)/g, (m) => ({ key: 'src.geograph', href: `https://www.geograph.org.uk/photo/${m[1]}` })],
  [/openplaques (\d+)/g, (m) => ({ key: 'src.openplaques', href: `https://openplaques.org/plaques/${m[1]}` })],
  [/nhle (\d+)/g, (m) => ({ key: 'src.nhle', id: m[1] as string, href: `https://historicengland.org.uk/listing/the-list/list-entry/${m[1]}` })],
  [/hes (LB\d+)/g, (m) => ({ key: 'src.hes', id: m[1] as string, href: `https://portal.historicenvironment.scot/designation/${m[1]}` })],
  [
    /cadw (\d+)/g,
    (m) => ({ key: 'src.cadw', id: m[1] as string, href: `https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=${m[1]}` }),
  ],
  [
    /gcr ([\d/]+|scotland|wales)/g,
    (m) => {
      const v = m[1] as string
      return { key: 'src.gcr', id: /\d/.test(v) ? v.replace(/\//g, ', ') : v.charAt(0).toUpperCase() + v.slice(1), href: null }
    },
  ],
  [/lpo ([^;]+)/g, (m) => ({ key: 'src.lpo', id: (m[1] as string).trim(), href: null })],
]

/** What a compact record's id says about where it came from (the layer drops `src` when the id carries it). */
function srcFromId(id: string): string {
  let m: RegExpExecArray | null
  if ((m = /^nhle-(\d+)$/.exec(id))) return `nhle ${m[1]}`
  if ((m = /^hes-lb(\d+)$/.exec(id))) return `hes LB${m[1]}`
  if ((m = /^cadw-(\d+)$/.exec(id))) return `cadw ${m[1]}`
  if ((m = /^op-(\d+)$/.exec(id))) return `openplaques ${m[1]}`
  if ((m = /^osm-([nwr])(\d+)$/.exec(id))) return `osm ${{ n: 'node', w: 'way', r: 'relation' }[m[1] as 'n' | 'w' | 'r']} ${m[2]}`
  if ((m = /^wd-(q\d+)$/.exec(id))) return `wikidata ${(m[1] as string).toUpperCase()}`
  return ''
}

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i

/**
 * Where a place's facts came from, as links to the source records (mirrors `sourceRefs` in `js/modal.js`): from
 * `src`, `wikidata` and, for compact layers, the id. Repeats collapse with a count. When nothing is recognised a
 * bare site name is shown as text and "hand" reads Added by the makers of this map; any other leftover is internal and is
 * dropped (BUG-020).
 */
export function sourceRefs(place: { id: string }, detail?: { src?: string | null; wikidata?: string | null } | null): SourceRef[] {
  let src = detail?.src || srcFromId(place.id)
  const wd = detail?.wikidata
  if (wd && !src.includes(wd)) src += `; wikidata ${wd}`
  const refs = new Map<string, SourceRef>()
  const add = (r: Omit<SourceRef, 'n'>) => {
    const k = `${r.key ?? ''}|${r.id ?? ''}|${r.text ?? ''}`
    const had = refs.get(k)
    if (had) had.n++
    else refs.set(k, { ...r, n: 1 })
  }
  for (const [re, make] of SOURCES) for (const m of src.matchAll(re)) add(make(m))
  if (!refs.size) {
    for (const piece of src.split(';')) {
      const t = piece.replace(/ \(official list\)\s*$/, '').trim()
      if (t === 'hand') add({ key: 'src.hand', href: null })
      else if (HOST.test(t)) add({ key: null, text: t, href: null })
    }
  }
  return [...refs.values()]
}
