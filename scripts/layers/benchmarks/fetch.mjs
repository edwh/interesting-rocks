// Ordnance Survey bench marks: the marks cut or fixed into walls, churches, bridges and milestones to record the height
// above sea level, from OS's complete bench mark archive.
// Source: https://www.ordnancesurvey.co.uk/geodesy-positioning/legacy-data/benchmark-search, "the complete benchmark
// archive (zipped CSV)", about 517,000 marks in Great Britain. Licence: Open Government Licence v3.0.
// Attribution: Contains OS data © Crown copyright and database right.
// Not every mark is kept (the owner, 24 December 2026: "No trig points but yes benchmarks"):
//   - the 192 fundamental bench marks, and the flush brackets that are not set in a trig pillar (highlights);
//   - the cut marks on churches, chapels and milestones;
//   - nothing in or on a trig pillar, and none of the other 480,000 cut marks, bolts and rivets on walls and rocks.
// OS stopped maintaining these heights decades ago, and many marks have gone with the walls they were cut in: each card
// says when the mark was last checked.
// The file is downloaded again only when OS says it changed (If-Modified-Since); its Last-Modified date is the revision.
// Usage: node scripts/layers/benchmarks/fetch.mjs [output] [raw dir]
//        (defaults scripts/work/layers/benchmarks.json, scripts/work/raw/benchmarks)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gridToEN, enToLatLon } from '../../osgb.mjs';
import { readable, title, year } from './words.mjs';

const URL_ZIP = 'https://www.ordnancesurvey.co.uk/documents/resources/CompleteBenchMarkArchive.zip';
const PAGE = 'https://www.ordnancesurvey.co.uk/geodesy-positioning/legacy-data/benchmark-search';
const UA = { 'User-Agent': 'interesting-rocks/1.0 (+https://interesting-rocks.org/)' };
const out = process.argv[2] || 'scripts/work/layers/benchmarks.json';
const raw = process.argv[3] || 'scripts/work/raw/benchmarks';
const fetched = new Date().toISOString().slice(0, 10);
fs.mkdirSync(raw, { recursive: true });

// ---- download -----------------------------------------------------------------------------------------------------
const zip = path.join(raw, 'CompleteBenchMarkArchive.zip');
const metaPath = zip + '.json';
const meta = fs.existsSync(zip) && fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : {};
const res = await fetch(URL_ZIP, { headers: { ...UA, ...(meta.lastModified ? { 'If-Modified-Since': meta.lastModified } : {}) } });
if (res.status === 200) {
  const body = Buffer.from(await res.arrayBuffer());
  if (body.subarray(0, 2).toString() !== 'PK') throw new Error('fetch failed: the archive is not a zip file');
  fs.writeFileSync(zip + '.tmp', body);
  fs.renameSync(zip + '.tmp', zip);
  fs.writeFileSync(metaPath, JSON.stringify({ url: URL_ZIP, lastModified: res.headers.get('last-modified') || '', downloaded: fetched }, null, 1));
  console.log(`downloaded ${body.length} bytes`);
} else if (res.status !== 304) {
  throw new Error(`fetch failed: HTTP ${res.status}`);
}
const lm = JSON.parse(fs.readFileSync(metaPath, 'utf8')).lastModified;
const revised = lm ? new Date(lm).toISOString().slice(0, 10) : fetched;
const csv = execFileSync('unzip', ['-p', zip, 'CompleteBenchMarkArchive.csv'], { maxBuffer: 1 << 28 }).toString('latin1');

// ---- the marks ----------------------------------------------------------------------------------------------------
const lines = csv.split(/\r?\n/).filter(Boolean);
const head = lines[0].split(',');
const col = (n) => head.indexOf(n);
const I = { ng: col('NG LETTERS'), e: col('EASTING'), n: col('NORTHING'), h: col('HEIGHT'), datum: col('DATUM'), type: col('TYPE OF MARK'),
  verified: col('VERIFIED DATE'), levelled: col('LEVELING DATE'), desc: col('DESCRIPTION') };
if (Object.values(I).some((i) => i < 0)) throw new Error('fetch failed: the archive has other columns: ' + head.join(','));

const TRIG = /\bT ?P\b|\bTRIG|\bPILLAR\b/;
const CHURCH = /\b(CH|CHURCH|CHAP|CHAPEL|CATH|CATHEDRAL)\b/;
const CHAPEL = /\b(CHAP|CHAPEL)\b/;
const MILESTONE = /\b(MS|MILE ?STONE)\b/;
// What the mark is cut in comes first: the words before the first direction, measurement or "side" ("ST STEPHENS CH NE ANG
// E FACE" is on the church; "NBM WALL NE SIDE RD SW FACE 11M SE METH CH" is on a wall near one).
const bearer = (d) => d.replace(/^(NBM|OSBM|BM)\s+/, '').split(/\s(?=(?:N|S|E|W|NE|NW|SE|SW|SIDE|FACE|ANG|OPP|\d))/)[0];
const records = [];
const counts = { fundamental: 0, bracket: 0, church: 0, milestone: 0, trig: 0, left: 0 };
for (const line of lines.slice(1)) {
  const f = line.split(',');
  // the description is the last column and may itself hold commas
  const desc = f.slice(I.desc).join(',').trim();
  const type = (f[I.type] || '').trim();
  let kind, tier;
  if (TRIG.test(desc)) { counts.trig++; continue; }
  if (type === 'FBM') { kind = 'Fundamental bench mark'; tier = 1; counts.fundamental++; }
  else if (type === 'FL BR') { kind = 'Flush bracket'; tier = 1; counts.bracket++; }
  else if (type === '' && CHURCH.test(bearer(desc)) && !/\b(HO|COTTS?|FM|SCH|LO)\b|\b(CH|CHURCH|CHAP|CHAPEL)\s+(ST|STREET|RD|ROAD|LA|LANE|ROW|HILL|YD|YARD|WALK|TERR|PL|SQ|CL|AVE)\b/.test(bearer(desc))) {
    kind = CHAPEL.test(bearer(desc)) ? 'Bench mark on a chapel' : 'Bench mark on a church'; tier = 2; counts.church++;
  } else if (type === '' && MILESTONE.test(bearer(desc))) { kind = 'Bench mark on a milestone'; tier = 2; counts.milestone++; }
  else { counts.left++; continue; }
  const ng = f[I.ng].trim(), e = f[I.e].trim(), n = f[I.n].trim();
  if (!/^[A-Z]{2}$/.test(ng) || !/^\d{4}$/.test(e) || !/^\d{4}$/.test(n)) continue;
  const [lat, lon] = enToLatLon(...gridToEN(ng + e + n));
  const height = Number.parseFloat(f[I.h]);
  const levelled = year(f[I.levelled]), verified = year(f[I.verified]);
  let name = kind;
  if (kind === 'Fundamental bench mark') {
    const place = /^(.+?)\s+FBM\b/.exec(desc)?.[1];
    if (place) name = `Fundamental bench mark, ${title(place.replace(/\s*\(\d{4}\)\s*/, ''))}`;
  } else if (kind === 'Flush bracket') {
    const no = /FL BR (?:NO )?([A-Z]?\d{3,6})\b/.exec(desc)?.[1];
    if (no) name = `Flush bracket ${no}`;
  }
  const facts = [
    !Number.isFinite(height) ? '' : f[I.datum].trim() === 'N' ? `${height.toFixed(2)} m above sea level (Ordnance Datum Newlyn)` : `${height.toFixed(2)} m above a local datum`,
    levelled ? `levelled in ${levelled}` : '',
    verified && verified !== levelled ? `last checked in ${verified}` : '',
  ].filter(Boolean).join(', ');
  records.push({
    id: `osbm-${ng.toLowerCase()}${e}${n}`,
    name,
    ll: [+lat.toFixed(5), +lon.toFixed(5)],
    kind,
    about: `${readable(desc)}.${facts ? ' ' + facts[0].toUpperCase() + facts.slice(1) + '.' : ''} OS no longer keeps these heights up to date, and the mark may have gone.`,
    year: levelled || undefined,
    grid: `${ng} ${e} ${n}`,
    url: PAGE,
    access: 'unknown',
    tier,
    src: `osbm ${ng}${e}${n}`,
    fetched,
    revised,
    photos: [],
  });
}
fs.writeFileSync(out, JSON.stringify(records));
console.log(`bench marks: ${records.length} kept (${counts.fundamental} fundamental, ${counts.bracket} flush brackets, ${counts.church} on churches, ` +
  `${counts.milestone} on milestones); left out ${counts.trig} on trig pillars and ${counts.left} others; revised ${revised}; wrote ${out}`);
