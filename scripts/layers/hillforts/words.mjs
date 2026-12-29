// The Atlas of Hillforts writes for archaeologists: "Univallate, contour hillfort at 230m OD, c. 200m N-S (Hogg 1975)".
// These rules put its summaries into ordinary words and cut them to a card's length. CC BY asks that changes are said:
// the layer's credit says the summaries are shortened and reworded.
const POINT = { N: 'north', S: 'south', E: 'east', W: 'west', NE: 'north-east', NW: 'north-west', SE: 'south-east', SW: 'south-west',
  NNE: 'north-north-east', ENE: 'east-north-east', ESE: 'east-south-east', SSE: 'south-south-east', SSW: 'south-south-west', WSW: 'west-south-west', WNW: 'west-north-west', NNW: 'north-north-west' };
const P = 'NNE|ENE|ESE|SSE|SSW|WSW|WNW|NNW|NE|NW|SE|SW|N|S|E|W';
const YEAR = String.raw`(?:1[6-9]|20)\d\d`;

export function plain(text) {
  return String(text || '').replace(/[\u0000-\u001f\u007f\u00a0]/g, ' ').replace(/_x000D_/g, ' ').replace(/\s+/g, ' ')
    // references: "(Hogg 1975)", "(1974, 41)", "(Cook et al 2007; 2008)", "(Atlas No.1184)", "(Fig. 3)"
    .replace(new RegExp(String.raw`\s*\((?:[^()]*\b${YEAR}[a-z]?\b[^()]*|(?:Atlas|SAM|NMR|HER|RCAHMS|Fig|see)\b[^()]*)\)`, 'g'), '')
    // the Atlas spells them several ways ("unvallate", "mulivallate", "bi-vallate")
    .replace(/\b(uni?|bi|tri|mul[a-z]*)-?vallate\b/gi, (_, a) => { const w = { u: 'single', b: 'double', t: 'triple', m: 'many' }[a[0].toLowerCase()]; return (/^[A-Z]/.test(a) ? w[0].toUpperCase() + w.slice(1) : w) + '-banked'; })
    .replace(/\b([NS])\.\s?([EW])\.?(?=[ ,;)])/g, '$1$2').replace(/\bO\.D\b\.?/g, 'OD')
    .replace(/\bvitrifaction\b/g, 'vitrification')
    .replace(/(\d)\s?m\s?(?:A?OD|asl)\b/g, '$1 m above sea level').replace(/\b(at|of) O\.?D\.?/g, '$1 sea level')
    .replace(/\bc\.?\s?(?=\d)/g, 'about ').replace(/\bca\.?\s?(?=\d)/g, 'about ')
    .replace(/(\d)\s?ha\b/g, '$1 hectares').replace(/\b1(?:\.0+)? hectares\b/g, '1 hectare')
    .replace(/(\d)(m|km|cm)\b/g, '$1 $2')
    // "N-S", "NE-SW" first, then single points; an initial ("W. Ford"), a grid reference ("SO 53 SW 1") and a postcode stay
    .replace(new RegExp(String.raw`(?<![A-Z0-9.] ?)\b(${P})[-–/](${P})\b(?!\.? [A-Z0-9][A-Z0-9])`, 'g'), (_, a, b) => `${POINT[a]} to ${POINT[b]}`)
    .replace(new RegExp(String.raw`(?<!\b[A-Z]{2} \d+ )(?<![A-Z]\.? ?)\b(${P})\b(?!\.\s?[A-Z][a-z]|\.[A-Z]| ?\d|')`, 'g'), (_, a) => POINT[a])
    .replace(new RegExp(String.raw`\b(on|to|the|from|in|its) (${P})\.(?= [A-Z])`, 'g'), (_, w, a) => `${w} ${POINT[a]}.`)
    .replace(new RegExp(String.raw`\b(north|south|east|west)((?: and| or|,) )(${P})\b`, 'g'), (_, a, b, c) => a + b + POINT[c])
    .replace(/\s?A?SL\b(?=[ ,.;])/g, (m, i, all) => (/\d m$/.test(all.slice(0, i)) ? ' above sea level' : m)).replace(/(\d)\.0(?= (?:m|km|hectares)\b)/g, '$1')
    // two or three letters are never somebody's initial
    .replace(new RegExp(String.raw`(?<!\b[A-Z]{2} \d+ )\b(${P.replace('|N|S|E|W', '')})\b(?! ?\d)`, 'g'), (_, a) => POINT[a])
    .replace(new RegExp(String.raw`(^|[.!?] )(${P})(?=,? [a-z])`, 'g'), (_, a, b) => a + POINT[b])
    .replace(/(^|[.!?] )(north|south|east|west)/g, (_, a, b) => a + b[0].toUpperCase() + b.slice(1))
    .replace(/\s+([,.;:])/g, '$1').replace(/([.,;:])\1+/g, '$1').replace(/\s+/g, ' ').trim();
}

const ABBREV = /(?:\b(?:c|ca|Co|St|Mt|No|Nos|Dr|Mr|Mrs|Prof|Rev|Fig|approx|et al|i\.e|e\.g|cf|Lt|Col|Capt|Gen|vs)|\b[A-Z])\.$/;
/** Whole sentences of a text up to most characters; at least the first, cut at a word when it alone is longer. */
export function sentences(text, most) {
  const parts = [];
  for (const bit of String(text).split(/(?<=[.!?])\s+(?=[A-Z0-9'"])/)) {
    if (parts.length && ABBREV.test(parts.at(-1))) parts[parts.length - 1] += ' ' + bit; else parts.push(bit);
  }
  let out = '';
  for (const p of parts) { if (out && out.length + 1 + p.length > most) break; out = out ? out + ' ' + p : p; }
  if (out.length > most) out = out.slice(0, most - 1).replace(/[\s,;:]+\S*$/, '') + '…';
  return out && !/[.!?…]$/.test(out) ? out + '.' : out;
}

const yes = (r, k) => r[k] === 'Yes';
/** What it is, as the card's type line: the shape that says most about the place. */
export function kindOf(r) {
  const type = yes(r, 'Hillfort Type: Promontory Fort') ? (yes(r, 'Topographic Position: Coastal Promontory') ? 'Coastal promontory fort' : 'Promontory fort')
    : yes(r, 'Hillfort Type: Marsh Fort') ? 'Marsh fort' : 'Hillfort';
  return r['Reliability of Interpretation'] === 'Confirmed' ? type : `Possible ${type[0].toLowerCase()}${type.slice(1)}`;
}

const PERIODS = [['Pre 1200BC', 'before 1200 BC'], ['1200BC - 800BC', '1200 to 800 BC'], ['800BC - 400BC', '800 to 400 BC'], ['400BC - AD50', '400 BC to AD 50'],
  ['AD50 - AD400', 'AD 50 to 400'], ['AD400 - AD800', 'AD 400 to 800'], ['Post AD800', 'after AD 800']];
const list = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1));
/** Finds date some of them: "Finds date from 800 to 400 BC and 400 BC to AD 50." */
export function datesOf(r) {
  const p = PERIODS.filter(([k]) => yes(r, 'Dating Evidence: ' + k)).map(([, v]) => v);
  return p.length ? `Dating evidence: ${list(p)}.` : '';
}

/** The name, without the country code; the table spells "II" as "Ii". */
export const nameOf = (r) => String(r.Name || '').replace(/\s+/g, ' ').trim().replace(/\b(?:Ii|Iii|Iv|Vi|Vii|Viii)\b/g, (m) => m.toUpperCase());
