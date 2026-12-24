// Memorial benches and their inscriptions, from OpenBenches (openbenches.org, Terence Eden, Elizabeth Eden and
// contributors). Licence: CC BY-SA 4.0 (a few, from Bath, Open Government Licence), so this layer is credited and shared
// under the same terms. API: https://openbenches.org/api/benches/ (all benches, as GeoJSON; documented in the project's
// README on GitHub). One request a run, which the site caches for ten minutes.
// Photos are not copied or shown: the bulk data does not name the photographers, and CC BY-SA needs the author named.
// Each bench links to its page on OpenBenches, where its photos are.
// Highlights: benches whose inscription speaks of the place ("who loved this place", "he loved this park", "sat here"),
// about 2,000 of the 40,000 in Britain and Ireland.
// Usage: node scripts/layers/benches/fetch.mjs [output] [raw dir]
//        (defaults scripts/work/layers/benches.json, scripts/work/raw/openbenches)
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://openbenches.org/api/benches/?truncated=false&media=true';
const UA = { 'User-Agent': 'interesting-rocks/1.0 (+https://interesting-rocks.org/)' };
const out = process.argv[2] || 'scripts/work/layers/benches.json';
const raw = process.argv[3] || 'scripts/work/raw/openbenches';
const fetched = new Date().toISOString().slice(0, 10);
fs.mkdirSync(raw, { recursive: true });

let data;
for (let attempt = 0; attempt < 4 && !data; attempt++) {
  const r = await fetch(API, { headers: UA }).catch(() => null);
  if (r?.ok) data = await r.json().catch(() => null);
  if (!data) await new Promise((res) => setTimeout(res, 10000 * (attempt + 1)));
}
if (!data?.features) throw new Error('fetch failed: no bench data from OpenBenches');
fs.writeFileSync(path.join(raw, 'benches.geojson'), JSON.stringify(data));

const STOCK = /^(in (loving |fond |happy |treasured )?(memory|remembrance|memories) of|dedicated to( the memory of)?|remembering|in celebration of( the life of)?|for|to)$/i;
const ABOUT_PLACE = new RegExp(String.raw`\b(lov(ed|es|ing)|enjoy(ed|s)?|favourite|liked|treasured)\b[^.\n]{0,40}\b(this|these|the)\s+` +
  String.raw`(place|view|views|spot|walk|park|beach|bay|garden|gardens|hill|river|harbour|sea|woods?|common|green)\b|\bsat here\b|` +
  String.raw`\bsit (here )?and (enjoy|admire|watch)|\bthis was (his|her|their) (favourite|special)`, 'i');
// Lines in capitals read better in ordinary case: "IN MEMORY OF JOHN SMITH" -> "In memory of John Smith" is beyond a
// rule, so each capitalised word gets a capital first letter only ("In Memory Of John Smith" is still easier to read).
const soften = (line) => (/[a-z]/.test(line) ? line : line.toLowerCase().replace(/(^|[\s"'(“‘-])([a-z])/g, (_, a, b) => a + b.toUpperCase()));

const records = [];
for (const f of data.features) {
  const [lon, lat] = f.geometry?.coordinates || [];
  if (!(lat >= 49.8 && lat <= 61 && lon >= -10.7 && lon <= 2)) continue;
  const text = String(f.properties?.popupContent || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
  // control characters (a tab, a stray byte) become spaces: the app refuses text that holds them
  const lines = text.split(/\r?\n/).map((l) => l.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).map(soften);
  if (!lines.length) continue;
  // The name: "In memory of <the next line>" when the inscription starts with the stock words, else its first line.
  let name;
  const i = lines.findIndex((l) => !STOCK.test(l));
  if (i > 0) name = `${lines.slice(0, i).join(' ')} ${lines[i]}`;
  else name = lines[0];
  // a line that breaks off mid-sentence ("In memory of a dear friend and a") carries on into the next
  for (let k = Math.max(i, 0) + 1; k < lines.length && /\b(and|a|an|the|of|to|for|with|who|our|my|his|her|their|by)$/i.test(name); k++) name += ' ' + lines[k];
  name = name.replace(/\s+/g, ' ').trim();
  if (name.length > 70) name = name.slice(0, 67).replace(/\s+\S*$/, '') + '…';
  records.push({
    id: `ob-${f.id}`,
    name,
    ll: [+lat.toFixed(5), +lon.toFixed(5)],
    kind: 'Memorial bench',
    about: lines.join(' / '),
    url: `https://openbenches.org/bench/${f.id}`,
    access: 'open',
    tier: ABOUT_PLACE.test(text) ? 1 : 2,
    src: `openbenches ${f.id}`,
    fetched,
    photos: [],
  });
}
fs.writeFileSync(out, JSON.stringify(records));
console.log(`benches: ${records.length} in Britain and Ireland of ${data.features.length}, ${records.filter((r) => r.tier === 1).length} highlights; wrote ${out}`);
