// How bench mark descriptions read: OS's abbreviations spelt out, in ordinary case (used by fetch.mjs, tested in
// scripts/layers/test/benchmarks.test.mjs).
// OS's own abbreviations (OSBM-list-abbreviations.pdf), longest first so that "FL BR" wins over "BR".
const ABBR = Object.entries({
  'FL BR': 'flush bracket', 'FBM': 'fundamental bench mark', 'NBM': 'new bench mark', 'OSBM': 'bench mark', 'BM': 'bench mark',
  'MS': 'milestone', 'CH': 'church', 'CHAP': 'chapel', 'CATH': 'cathedral', 'METH': 'Methodist', 'WES METH': 'Wesleyan Methodist',
  'CONGL': 'Congregational', 'BAPT': 'Baptist', 'PRESB': 'Presbyterian', 'RC': 'Roman Catholic', 'INDPT': 'Independent',
  'G YD': 'graveyard', 'CEMY': 'cemetery', 'TWR': 'tower', 'BUTT': 'buttress', 'ANG': 'corner', 'ABUT': 'abutment',
  'PARA': 'parapet', 'BR': 'bridge', 'RD': 'road', 'ST': 'street', 'LA': 'lane', 'TK': 'track', 'JUNC': 'junction',
  'ENT': 'entrance', 'OPP': 'opposite', 'APPROX': 'about', 'BLDG': 'building', 'BLDGS': 'buildings', 'OUTBLDG': 'outbuilding',
  'HO': 'house', 'FM': 'farm', 'COTT': 'cottage', 'COTTS': 'cottages', 'SCH': 'school', 'PH': 'pub', 'PO': 'post office',
  'VIC': 'vicarage', 'REC': 'rectory', 'LO': 'lodge', 'RLY': 'railway', 'STA': 'station', 'STR': 'stream', 'CUL': 'culvert',
  'GT P': 'gatepost', 'GTP': 'gatepost', 'STO': 'stone', 'MEML': 'memorial', 'MON': 'monument', 'DIS': 'disused',
  'REMS OF': 'remains of', 'PSH': 'parish', 'NO': 'number', 'C': 'middle of', 'WKS': 'works', 'GD': 'ground', 'GDNS': 'gardens',
  'L HO': 'lighthouse', 'D FN': 'drinking fountain', 'FN': 'fountain', 'TR': 'trough', 'LB': 'letter box',
  'N': 'north', 'S': 'south', 'E': 'east', 'W': 'west', 'NE': 'north-east', 'NW': 'north-west', 'SE': 'south-east', 'SW': 'south-west',
}).sort((a, b) => b[0].length - a[0].length);
// not after an apostrophe: the S of "MAGNUS'S" is not south
const ABBR_RE = new RegExp(`(?<!['\u2019])\\b(${ABBR.map(([k]) => k.replace(/ /g, '\\s+')).join('|')})\\b`, 'g');
const WORD = new Map(ABBR.map(([k, v]) => [k, v]));
const KEEP_CAPS = new Set(['Methodist', 'Wesleyan', 'Congregational', 'Baptist', 'Presbyterian', 'Roman', 'Catholic', 'Independent']);

/** "NBM WALL NE SIDE RD SW FACE 11M SE METH CH" -> "New bench mark, wall, north-east side of the road..." kept simple:
 *  abbreviations spelt out, metres written "11 m", lower case but for the words that keep a capital. */
export function readable(desc) {
  let s = desc.replace(/\s+/g, ' ').trim()
    // "ST STEPHENS CH", "ST JOHN THE BAPTIST CH", "ST MARYS RC CHAP": Saint and the name up to the church; Street elsewhere
    .replace(/\bST ((?:[A-Z][A-Z'\u2019]* ){1,4}?)(?=(?:(?:RC|METH|BAPT|CONGL|PRESB|PAR|PSH|PARISH|UF|EPISC|C OF E) )?(?:CH|CHURCH|CHAP|CHAPEL|CATH)\b)/g,
      (_, n) => `\u0001St ${n.trim().toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(The|Of|And)\b/g, (w) => w.toLowerCase()).replace(/['\u2019]S\b/g, "'s")}\u0002 `)
    // spell out the abbreviations outside what is already done (a saint's name keeps its letters)
    .split(/(\u0001[^\u0002]*\u0002)/).map((part) => part.startsWith('\u0001') ? part : part.replace(ABBR_RE, (m) => `\u0001${WORD.get(m.replace(/\s+/g, ' '))}\u0002`)).join('')
    .replace(/(\d+(?:\.\d+)?)M\b/g, '$1 m');
  // codes such as a bracket's number "S3044" keep their capitals; "NO27" is "no. 27"
  s = s.replace(/\bNO ?(\d+)\b/g, 'no. $1').replace(/\b([A-Z]\d{3,6})\b/g, '\u0001$1\u0002');
  s = s.split(/(\u0001[^\u0002]*\u0002)/).map((part) => part.startsWith('\u0001') ? part.slice(1, -1) : part.toLowerCase()).join('');
  s = s.replace(/\b[a-z]+\b/g, (w) => { const c = w[0].toUpperCase() + w.slice(1); return KEEP_CAPS.has(c) ? c : w; });
  return s[0].toUpperCase() + s.slice(1);
}
export const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Of|The|And|On|In|By|Upon)\b/g, (w) => w.toLowerCase());
export const year = (v) => (/^(18|19|20)\d\d$/.test((v || '').trim()) ? v.trim() : '');

