// Hillforts of Britain and Ireland, from the Atlas of Hillforts (Gary Lock and Ian Ralston, universities of Oxford and
// Edinburgh), as deposited with the Archaeology Data Service: https://doi.org/10.5284/1118744, licence CC BY 4.0 (the
// owner, 29 December 2026: "add hillforts if usage permits"). The copies on the Atlas's own site and on ArcGIS are
// CC BY-SA; this one is used because its licence asks for credit only. It is a snapshot of 2012 to 2016, read again every
// week like every source: a new version of it, or its disappearance, shows at once.
//
// Kept: the forts with something still standing ("Monument Condition: Extant"). Left out: those seen only as crop marks
// from the air or destroyed, about 750 of 4,147, where a visitor would find a field.
// Each links to its page in the Atlas. Photos: Wikimedia Commons through Wikidata's "Atlas of Hillforts ID" (P4102), free
// licences with a named author only. Highlights: confirmed forts with a photo or a Wikipedia article.
// Usage: node scripts/layers/hillforts/fetch.mjs [output] [raw dir]
import fs from 'node:fs';
import path from 'node:path';
import { cleanArtist, fallbackArtist } from '../../app/lib/artist.mjs';
import { datesOf, kindOf, nameOf, plain, sentences } from './words.mjs';

const CSV = 'https://archaeologydataservice.ac.uk/catalogue/adsdata/arch-6508-1/dissemination/Hillfort-atlas-main-table.csv';
const UA = { 'User-Agent': 'interesting-rocks/1.0 (+https://interesting-rocks.org/)' };
const out = process.argv[2] || 'scripts/work/layers/hillforts.json';
const raw = process.argv[3] || 'scripts/work/raw/hillforts';
const fetched = new Date().toISOString().slice(0, 10);
const ABOUT_MOST = 420;
fs.mkdirSync(raw, { recursive: true });
fs.mkdirSync(path.dirname(out), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, as) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(180000) }).catch(() => null);
    const v = r?.ok ? await r[as]().catch(() => null) : null;
    if (v) return v;
    await sleep(5000 * (attempt + 1));
  }
  throw new Error('fetch failed: ' + url.slice(0, 120));
}
/** A CSV with quoted fields that hold commas, quotes and line breaks, as rows keyed by the header. */
export function parseCsv(text) {
  const rows = [[]];
  let field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') field += c; else if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',' || c === '\n') { rows.at(-1).push(field); field = ''; if (c === '\n') rows.push([]); }
    else if (c !== '\r') field += c;
  }
  rows.at(-1).push(field);
  const [head, ...rest] = rows.filter((r) => r.length > 1);
  return rest.map((r) => Object.fromEntries(head.map((k, i) => [k.trim(), (r[i] || '').trim()])));
}

const file = path.join(raw, 'main-table.csv');
fs.writeFileSync(file, await get(CSV, 'text'));
const rows = parseCsv(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''));
if (rows.length < 4000) throw new Error(`fetch failed: only ${rows.length} hillforts in the Atlas's table`);

// ---- Wikidata: photos, Wikipedia articles and other registers' numbers ----
const wd = new Map();
const q = `SELECT ?i ?a ?img ?wp WHERE { ?i wdt:P4102 ?a. OPTIONAL { ?i wdt:P18 ?img } OPTIONAL { ?wp schema:about ?i; schema:isPartOf <https://en.wikipedia.org/> } }`;
for (const b of (await get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), 'json')).results.bindings) {
  const key = b.a.value.replace(/^[A-Za-z]+/, '').padStart(4, '0');
  const old = wd.get(key) || {};
  wd.set(key, { id: old.id || b.i.value.split('/').pop(), wp: old.wp || b.wp?.value, file: old.file || (b.img && 'File:' + decodeURIComponent(b.img.value.split('/').pop()).replace(/_/g, ' ')) });
}

const records = [];
for (const r of rows) {
  if (r['Monument Condition: Extant'] !== 'Yes') continue;
  const lat = +r.Latitude, lon = +r.Longitude;
  if (!(lat >= 49.8 && lat <= 61 && lon >= -10.7 && lon <= 2)) continue;
  const code = r['Site Name'].split(' ')[0]; // EN0001, and IOM1234 for the Isle of Man
  const w = wd.get(r['Atlas Number'].padStart(4, '0'));
  const also = r['Alternative Name(s)'] && `Also called ${r['Alternative Name(s)'].split(/\s*;\s*/).slice(0, 3).join(', ')}.`;
  const parish = r['Current Parish/Community/Council/Townland'], county = r['Current County or Unitary Authority'] || r['Historic County'];
  records.push({
    name: nameOf(r), ll: [+lat.toFixed(5), +lon.toFixed(5)], kind: kindOf(r),
    place: [...new Set([parish, county].filter((x) => x && !nameOf(r).includes(x)))].join(', ') || undefined,
    about: [sentences(plain(r['Summary Description']), ABOUT_MOST), datesOf(r)].filter(Boolean).join(' '),
    note: [also, r['Monument Condition: Likely Destroyed'] === 'Yes' && 'Partly destroyed.'].filter(Boolean).join(' ') || undefined,
    url: w?.wp || r['Record URL'].replace(/^http:/, 'https:') || `https://hillforts.arch.ox.ac.uk/records/${code}.html`,
    access: 'unknown', src: `hillforts ${code}` + (w ? `; wikidata ${w.id}` : ''), fetched,
    _sure: r['Reliability of Interpretation'] === 'Confirmed', _wp: !!w?.wp, _file: w?.file, photos: [],
  });
}

const FREE = /^(CC BY(-SA)? \d\.\d( [a-z]{2})?|CC0( 1\.0)?|Public domain)$/i;
const strip = (s) => (s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const withFile = records.filter((r) => r._file);
for (let i = 0; i < withFile.length; i += 50) {
  const batch = withFile.slice(i, i + 50);
  const j = await get('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ action: 'query', titles: batch.map((r) => r._file).join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '1280', format: 'json' }), 'json');
  const norm = new Map((j.query?.normalized || []).map((n) => [n.from, n.to]));
  const pages = new Map(Object.values(j.query?.pages || {}).map((p) => [p.title, p]));
  for (const r of batch) {
    const ii = pages.get(norm.get(r._file) || r._file)?.imageinfo?.[0], m = ii?.extmetadata || {};
    const license = strip(m.LicenseShortName?.value), artist = strip(m.Artist?.value).slice(0, 80);
    const named = artist && cleanArtist(artist, ii?.descriptionurl) !== fallbackArtist(ii?.descriptionurl);
    if (ii && FREE.test(license) && (named || !/^CC BY/i.test(license)))
      r.photos = [{ src: ii.thumburl || ii.url, page: ii.descriptionurl, license, artist: artist || 'Unknown', title: r._file.replace(/^File:/, '') }];
  }
  await sleep(400);
}
fs.writeFileSync(out, JSON.stringify(records.map(({ _sure, _wp, _file, ...r }) => ({ ...r, tier: _sure && (r.photos.length || _wp) ? 1 : 2 }))));
const n = (f) => records.filter(f).length;
console.log(`hillforts: ${records.length} of ${rows.length} still to be seen, ${n((r) => r._sure)} of them confirmed; ${n((r) => r.photos.length)} with a photo, ${n((r) => r._wp)} with a Wikipedia article; wrote ${out}`);
