// Mills, lighthouses, estate buildings, old street furniture and village curiosities: five layers built from three
// kinds of source, one kind of place at a time (the owner, 24 December 2026: "windmills etc, pinfold etc").
//
// Sources, in the order they win when two describe the same place:
//   1. Wikidata (CC0): items of the kind's classes (and their subclasses) in the United Kingdom or Ireland, with a photo
//      (P18) and an English Wikipedia article where there is one, and the list entry numbers that tie them to 2.
//   2. The national lists of listed buildings (Open Government Licence v3.0): Historic England's National Heritage List,
//      Historic Environment Scotland's designations and Cadw's, searched by name ("DOVECOTE 30M WEST OF ...").
//   3. OpenStreetMap (ODbL 1.0, © OpenStreetMap contributors): the kind's tags, read from the downloaded extract
//      (scripts/osm/osm_extract.py; the tags are kept by scripts/osm/filters.txt).
// Two records are the same place when they share an id (a Wikidata item, a list entry, an OpenStreetMap object) or are
// of the same kind within SAME_PLACE_M of each other. The first keeps its name and fills in what it lacks from the others.
// Photos: Wikimedia Commons, free licences with a named author only (as every other layer).
//
// Writes one work file per layer into scripts/work/layers: mills.json, lighthouses.json, estate.json, street.json,
// village.json. Usage: node scripts/layers/curiosities/fetch.mjs [work dir] [only these kinds, comma-separated]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cleanArtist, fallbackArtist } from '../../app/lib/artist.mjs';

const UA = { 'User-Agent': 'interesting-rocks/1.0 (+https://interesting-rocks.org/)' };
const OUT = process.argv[2] || 'scripts/work/layers';
const ONLY = process.argv[3] ? new Set(process.argv[3].split(',')) : null;
const fetched = new Date().toISOString().slice(0, 10);
const SAME_PLACE_M = 60;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the kinds ----------------------------------------------------------------------------------------------------
// osm: a test of an element's tags. listed: the words a list entry's name must contain (upper case, for the services'
// LIKE), and a test of the title-cased name that the words are what the entry is (so "Pound Farm" is not a pound).
const H = (t, ...v) => v.includes(t.historic);
const REIGN = { VR: 'Queen Victoria, 1837 to 1901', EVIIR: 'Edward VII, 1901 to 1910', GR: 'George V, 1910 to 1936', GVR: 'George V, 1910 to 1936', EVIIIR: 'Edward VIII, 1936', GVIR: 'George VI, 1936 to 1952' };
const CYPHER = { VR: 'Victorian post box', EVIIR: 'Edward VII post box', GR: 'George V post box', GVR: 'George V post box', EVIIIR: 'Edward VIII post box', GVIR: 'George VI post box' };
const KINDS = [
  { key: 'windmill', layer: 'mills', label: 'Windmill', wd: ['Q38720'], access: 'unknown',
    osm: (t) => t.man_made === 'windmill' || H(t, 'windmill') || t.building === 'windmill',
    like: ['WINDMILL', 'WIND MILL', 'TOWER MILL', 'POST MILL', 'SMOCK MILL'], is: /\b(wind ?mill|tower mill|post mill|smock mill)\b/i },
  { key: 'watermill', layer: 'mills', label: 'Watermill', wd: ['Q185187'], access: 'unknown',
    osm: (t) => t.man_made === 'watermill' || H(t, 'watermill', 'mill', 'old_mill', 'grinding_mill', 'horizontal_water_mill', 'cider_mill'),
    like: ['WATERMILL', 'WATER MILL', 'CORN MILL'], is: /\b(water ?mill|corn mill)\b/i },
  { key: 'lighthouse', layer: 'lighthouses', label: 'Lighthouse', wd: ['Q39715'], access: 'unknown',
    osm: (t) => t.man_made === 'lighthouse' || H(t, 'lighthouse'),
    like: ['LIGHTHOUSE'], is: /\blighthouses?\b/i },
  { key: 'dovecote', layer: 'estate', label: 'Dovecote', wd: ['Q948878'], access: 'unknown',
    osm: (t) => t.man_made === 'dovecote' || H(t, 'dovecote', 'dovecot') || t.building === 'dovecote',
    like: ['DOVECOTE', 'DOVECOT', 'DOVE COTE', 'PIGEON HOUSE', 'COLUMBARIUM'], is: /\b(dove ?cote|dovecot|pigeon house|columbarium)\b/i },
  { key: 'icehouse', layer: 'estate', label: 'Ice house', wd: ['Q253893'], access: 'unknown',
    osm: (t) => H(t, 'ice_house', 'ice_well') || t.man_made === 'ice_house' || t.building === 'ice_house',
    like: ['ICEHOUSE', 'ICE HOUSE', 'ICE WELL'], is: /\b(ice ?house|ice well)\b/i },
  { key: 'limekiln', layer: 'estate', label: 'Lime kiln', wd: ['Q59772'], access: 'open',
    osm: (t) => H(t, 'lime_kiln', 'limekiln', 'lime_kilns') || ((H(t, 'kiln') || t.man_made === 'kiln') && /lime/.test(t.product || '')),
    like: ['LIMEKILN', 'LIME KILN'], is: /\blime ?kilns?\b/i },
  { key: 'postbox', layer: 'street', label: 'Old post box', wd: ['Q58663'], access: 'open',
    osm: (t) => (t.amenity === 'post_box' && CYPHER[t.royal_cypher]) || H(t, 'post_box'),
    like: ['PILLAR BOX', 'WALL BOX', 'LETTER BOX', 'POST BOX', 'POSTBOX', 'LAMP BOX'], is: /\b(pillar|wall|lamp|letter|post) ?box\b/i },
  { key: 'fountain', layer: 'street', label: 'Drinking fountain', wd: ['Q1630622'], access: 'open',
    osm: (t) => H(t, 'drinking_fountain', 'water_fountain') || (t.historic && (t.man_made === 'drinking_fountain' || t.amenity === 'drinking_water')),
    like: ['DRINKING FOUNTAIN'], is: /\bdrinking fountains?\b/i },
  { key: 'trough', layer: 'street', label: 'Horse trough', wd: ['Q2673976'], access: 'open',
    osm: (t) => H(t, 'trough', 'water_trough', 'horse_trough', 'cattle_trough', 'sheep-trough') || (t.amenity === 'watering_place' && t.historic),
    like: ['HORSE TROUGH', 'CATTLE TROUGH', 'WATER TROUGH', 'DRINKING TROUGH'], is: /\b(horse|cattle|water|drinking) troughs?\b/i },
  { key: 'sundial', layer: 'street', label: 'Sundial', wd: ['Q80793'], access: 'unknown',
    osm: (t) => t.man_made === 'sundial' || H(t, 'sundial') || (t.amenity === 'clock' && t.display === 'sundial'),
    like: ['SUNDIAL'], is: /\bsundials?\b/i },
  { key: 'pound', layer: 'village', label: 'Village pound', wd: ['Q4764963'], access: 'open',
    osm: (t) => H(t, 'pound', 'pinfold', 'village_pound', 'animal_pound'),
    like: ['PINFOLD', 'POUND'], is: /\bpinfold\b|^(the |former |old |remains of )?(village |parish |animal |stock |cattle )?pound\b/i },
  { key: 'lockup', layer: 'village', label: 'Lock-up', wd: ['Q7930717'], access: 'open',
    osm: (t) => H(t, 'lock-up', 'lock_up', 'village lock-up') || t.building === 'lock_up',
    like: ['LOCK UP', 'LOCK-UP', 'LOCKUP', 'BLIND HOUSE'], is: /\block-? ?up\b|\bblind house\b/i },
  { key: 'stocks', layer: 'village', label: 'Stocks', wd: ['Q1484064'], access: 'open',
    osm: (t) => H(t, 'stocks', 'punishment_stocks', 'whipping_post'),
    like: ['STOCKS', 'WHIPPING POST'], is: /^(the |village |parish |old )?(stocks|whipping post)\b/i },
  { key: 'pump', layer: 'village', label: 'Village pump', wd: ['Q1575127'], access: 'open',
    osm: (t) => H(t, 'water_pump', 'village_pump', 'pump') || (t.historic && /^(water_pump|village_pump|pump)$/.test(t.man_made || '')),
    like: ['PUMP'], is: /^(the |old |former )?(village |parish |town |hand |water |cast iron )?pump\b/i },
  { key: 'holloway', layer: 'village', label: 'Holloway', wd: ['Q476352'], access: 'open',
    osm: (t) => H(t, 'hollow_way', 'holloway') || t.holloway === 'yes', like: [] },
  { key: 'maze', layer: 'village', label: 'Turf maze', wd: ['Q689432', 'Q6884646'], access: 'open',
    osm: (t) => H(t, 'maze', 'mizmaze'), like: ['MIZMAZE', 'TURF MAZE', 'TROY TOWN'], is: /\b(mizmaze|turf maze|troy town)\b/i },
];
const kinds = KINDS.filter((k) => !ONLY || ONLY.has(k.key));
const CONJ = /\s(?:with|including|incorporating|and)\s/i;
const head = (n) => n.split(CONJ)[0];
const BUILDING = /(cottages?|farm(house)?|house|houses|inn|hotel|lane|street|road|hall|rooms?|works|barn|villa|terrace|close|keepers?'?|yard|place|row|court|lodge|bungalow|mews|chambers)\b/;

// ---- helpers ------------------------------------------------------------------------------------------------------
async function getJson(url, init = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    let why;
    const r = await fetch(url, { ...init, headers: { ...UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(180000) }).catch((e) => { why = String(e).slice(0, 120); return null; });
    if (r?.ok) {
      const text = await r.text().catch((e) => { why = String(e).slice(0, 120); return ''; });
      try { const j = JSON.parse(text); if (!j.error) return j; why = 'error: ' + JSON.stringify(j.error).slice(0, 160); } catch { why = why || 'not JSON: ' + text.slice(0, 160); }
    } else if (r) why = `HTTP ${r.status}`;
    console.error(`  retry ${attempt + 1} (${why}) ${String(url).slice(0, 70)}`);
    await sleep(4000 * (attempt + 1));
  }
  throw new Error('fetch failed: ' + String(url).slice(0, 120));
}
function titleCase(s) {
  return s.toLowerCase().replace(/[a-z0-9'’]+/g, (w) => {
    if (/^(?=[ivxlc]+$)c{0,3}(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(w) && w.length <= 5) return w.toUpperCase();
    return w[0].toUpperCase() + w.slice(1);
  }).replace(/\b(Of|The|And|At|On|In|To|For|With|Adjoining|Approximately|Metres?|Yards?|M)\b/g, (w, _, i) => (i === 0 ? w : w.toLowerCase()))
    .replace(/(\d)\s?M\b/g, '$1 m').replace(/\b([A-Z][a-z]) (\d{3,5}) (\d{3,5})\b/g, (_, g, e, n) => `${g.toUpperCase()} ${e} ${n}`)
    .replace(/\s+/g, ' ').trim();
}
const clean = (t) => (t == null ? t : String(t).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() || undefined);
const rad = (x) => (x * Math.PI) / 180;
function metres(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
const inArea = ([lat, lon]) => lat >= 49.8 && lat <= 61 && lon >= -10.7 && lon <= 2;
const ll = (lat, lon) => [+(+lat).toFixed(5), +(+lon).toFixed(5)];

// Places to name what has no name of its own ("Village pound, Grassington"): towns, villages and hamlets in the extract.
const OSM = new URL('../../osm/osm_extract.py', import.meta.url).pathname;
const osmQuery = (q) => JSON.parse(execFileSync('python3', [OSM, 'query', '-'], { input: q, maxBuffer: 1 << 30 })).elements;
const places = osmQuery('[out:json];(node["place"~"^(city|town|village|hamlet|suburb)$"]["name"](area.gb););out center tags;')
  .map((e) => ({ name: e.tags.name, ll: [e.lat, e.lon] }));
const placeGrid = new Map();
for (const p of places) { const k = `${Math.round(p.ll[0] * 10)},${Math.round(p.ll[1] * 10)}`; placeGrid.set(k, [...(placeGrid.get(k) || []), p]); }
function nearestPlace(at) {
  let best = null, bd = 4000;
  const [a, b] = [Math.round(at[0] * 10), Math.round(at[1] * 10)];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of placeGrid.get(`${a + i},${b + j}`) || []) {
    const d = metres(at, p.ll); if (d < bd) { bd = d; best = p; }
  }
  return best?.name;
}

// ---- 1. Wikidata --------------------------------------------------------------------------------------------------
async function wikidata(kind) {
  // One query per class, the class written in: Wikidata's planner times out when the classes come through VALUES.
  const bindings = [];
  for (const cls of kind.wd) {
    for (const cty of ['Q145', 'Q27']) {
      const q = `SELECT ?i ?iLabel ?iDescription ?c ?img ?wp ?nhle ?hes ?cadw WHERE {
        ?i wdt:P31/wdt:P279* wd:${cls}; wdt:P17 wd:${cty}; wdt:P625 ?c.
        OPTIONAL { ?i wdt:P18 ?img } OPTIONAL { ?wp schema:about ?i; schema:isPartOf <https://en.wikipedia.org/> }
        OPTIONAL { ?i wdt:P1216 ?nhle } OPTIONAL { ?i wdt:P709 ?hes } OPTIONAL { ?i wdt:P1459 ?cadw }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
      bindings.push(...(await getJson('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q))).results.bindings);
      await sleep(500);
    }
  }
  const j = { results: { bindings } };
  const by = new Map();
  for (const b of j.results.bindings) {
    const id = b.i.value.split('/').pop();
    const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(b.c.value);
    if (!m || by.has(id)) continue;
    const at = ll(m[2], m[1]);
    if (!inArea(at)) continue;
    const label = b.iLabel?.value;
    if (!label || label === id) continue;
    // a whole listing that only includes the thing ("Inveresk Lodge with Sundial and Garden Walls") is not it
    if (kind.is && CONJ.test(label) && !kind.is.test(head(label))) continue;
    const refs = [`wikidata ${id}`];
    if (b.nhle) refs.push(`nhle ${b.nhle.value}`);
    if (b.hes) refs.push(`hes ${b.hes.value}`);
    if (b.cadw) refs.push(`cadw ${b.cadw.value}`);
    const desc = b.iDescription?.value || '';
    // "Animal pound in Spaunton, Ryedale, North Yorkshire, England, UK" says where it is, not what it is
    const where = /^[^,]*? in ([A-Z].*)$/.exec(desc);
    by.set(id, {
      name: label, ll: at, kind: kind.label,
      place: where ? where[1].replace(/,? (England|Scotland|Wales|Northern Ireland|Ireland|UK|United Kingdom)(?=,|$)/g, '').replace(/,\s*$/, '') || undefined : undefined,
      about: desc && !where ? desc[0].toUpperCase() + desc.slice(1) + '.' : undefined,
      url: b.wp?.value || `https://www.wikidata.org/wiki/${id}`,
      file: b.img ? 'File:' + decodeURIComponent(b.img.value.split('/').pop()).replace(/_/g, ' ') : undefined,
      refs, wikipedia: !!b.wp,
    });
  }
  return [...by.values()];
}

// ---- 2. The lists of listed buildings -----------------------------------------------------------------------------
const NHLE = 'https://services-eu1.arcgis.com/ZOdPfBS3aqqDYPUQ/arcgis/rest/services/National_Heritage_List_for_England_NHLE_v02_VIEW/FeatureServer/0/query';
const HES = 'https://inspire.hes.scot/arcgis/rest/services/HES/HES_Designations/MapServer/0/query';
const CADW = 'https://datamap.gov.wales/geoserver/inspire-wg/ows';
const likeAny = (field, words) => words.map((w) => `${field} LIKE '%${w.replace(/'/g, "''")}%'`).join(' OR ');
async function listedEngland(kind) {
  const out = [];
  for (let offset = 0; ; offset += 2000) {
    const p = new URLSearchParams({ where: likeAny('Name', kind.like), outFields: 'ListEntry,Name,Grade,hyperlink', outSR: '4326', returnGeometry: 'true',
      orderByFields: 'ListEntry', resultOffset: String(offset), resultRecordCount: '2000', f: 'json' });
    const j = await getJson(NHLE + '?' + p);
    for (const f of j.features) {
      const pt = f.geometry?.points?.[0] || (f.geometry?.x != null ? [f.geometry.x, f.geometry.y] : null);
      if (!pt) continue;
      const a = f.attributes;
      out.push({ name: titleCase(a.Name.replace(/\s*\(SEE DETAILS FOR FURTHER ADDRESS INFORMATION\)/i, '')), ll: ll(pt[1], pt[0]), grade: a.Grade,
        url: a.hyperlink || `https://historicengland.org.uk/listing/the-list/list-entry/${a.ListEntry}`, refs: [`nhle ${a.ListEntry}`] });
    }
    if (!j.exceededTransferLimit && j.features.length < 2000) break;
    await sleep(500);
  }
  return out;
}
async function listedScotland(kind) {
  const post = (params) => getJson(HES, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...params, f: 'json' }) });
  const ids = (await post({ where: `DES_TYPE='Listed Building' AND (${likeAny('DES_TITLE', kind.like)})`, returnIdsOnly: 'true' })).objectIds || [];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 500) {
    const j = await post({ objectIds: ids.slice(i, i + 500).join(','), outFields: 'DES_REF,DES_TITLE,CATEGORY,LINK', outSR: '4326', returnGeometry: 'true' });
    for (const f of j.features) {
      const a = f.attributes;
      if (out.has(a.DES_REF) || f.geometry?.x == null) continue;
      out.set(a.DES_REF, { name: titleCase(a.DES_TITLE), ll: ll(f.geometry.y, f.geometry.x), grade: a.CATEGORY, url: a.LINK, refs: [`hes ${a.DES_REF}`] });
    }
    await sleep(500);
  }
  return [...out.values()];
}
async function listedWales(kind) {
  const out = [];
  const filter = kind.like.map((w) => `strToUpperCase(Name) LIKE '%${w}%'`).join(' OR ');
  for (let start = 0; ; start += 1000) {
    const p = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'inspire-wg:Cadw_ListedBuildings', outputFormat: 'application/json',
      srsName: 'EPSG:4326', sortBy: 'RecordNumber', cql_filter: filter, startIndex: String(start), count: '1000' });
    const j = await getJson(CADW + '?' + p);
    for (const f of j.features) {
      let c = f.geometry?.coordinates; if (!c) continue;
      if (f.geometry.type === 'MultiPoint') c = c[0];
      const a = f.properties;
      out.push({ name: titleCase(a.Name), ll: ll(c[1], c[0]), grade: a.Grade, url: `https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=${a.RecordNumber}`, refs: [`cadw ${a.RecordNumber}`] });
    }
    if (j.features.length < 1000) break;
    await sleep(500);
  }
  return out;
}
async function listed(kind) {
  if (!kind.like.length) return [];
  const all = [...await listedEngland(kind), ...await listedScotland(kind), ...await listedWales(kind)];
  // "Pound Cottage", "Stocks Farmhouse", "Pump Room", "Windmill Inn": the word names a building, not the thing
  const named = new RegExp(`(${kind.is.source.replace(/^\^/, '')})\\s+${BUILDING.source}`, 'i');
  // and the thing must be what the entry is about, not something it includes: the words before "with", "including" or
  // "and" must name it ("Stocks and Whipping Post" stays; "The Manor House with Garden Walls and Dovecot" goes)
  return all.filter((r) => kind.is.test(head(r.name)) && !named.test(r.name))
    .map((r) => ({ ...r, kind: kind.label, about: r.grade ? (/^[ABC]$/.test(r.grade) ? `Listed in category ${r.grade}.` : `Listed at Grade ${r.grade}.`) : undefined }));
}

// ---- 3. OpenStreetMap ---------------------------------------------------------------------------------------------
let osmAll = null;
function osm(kind) {
  if (!osmAll) {
    // every element the kinds might use, read once (the extract's index holds only the tags in filters.txt)
    osmAll = osmQuery(`[out:json];(nwr["historic"](area.gb);nwr["man_made"~"^(windmill|watermill|lighthouse|dovecote|sundial|ice_house|kiln)$"](area.gb);
      nwr["amenity"="post_box"]["royal_cypher"](area.gb);nwr["amenity"="watering_place"](area.gb);nwr["holloway"](area.gb);nwr["building"~"^(windmill|dovecote|ice_house|lock_up)$"](area.gb););out center tags;`);
  }
  const type = { n: 'node', w: 'way', r: 'relation' };
  return osmAll.filter((e) => kind.osm(e.tags || {}) && !['private', 'no'].includes(e.tags.access)).map((e) => {
    const t = e.tags, at = ll(e.lat ?? e.center.lat, e.lon ?? e.center.lon);
    const refs = [`osm ${type[e.type[0]]} ${e.id}`];
    if (/^Q\d+$/.test(t.wikidata || '')) refs.push(`wikidata ${t.wikidata}`);
    if (/^\d{7}$/.test(t.HE_ref || '')) refs.push(`nhle ${t.HE_ref}`);
    const label = kind.key === 'postbox' && CYPHER[t.royal_cypher] ? CYPHER[t.royal_cypher] : kind.label;
    const name = t.name && !/^(post ?box|pillar box|windmill|watermill|mill|lighthouse|dovecote|pound|pinfold|stocks|pump|sundial|trough)$/i.test(t.name.trim()) ? t.name : null;
    return {
      name, ll: at, kind: label,
      about: [t.description, t.inscription ? `Inscription: ${t.inscription}` : '', t.royal_cypher && CYPHER[t.royal_cypher] ? `Royal cypher ${t.royal_cypher} (${REIGN[t.royal_cypher]}).` : ''].filter(Boolean).join(' ') || undefined,
      url: `https://www.openstreetmap.org/${type[e.type[0]]}/${e.id}`,
      file: (t.wikimedia_commons || '').startsWith('File:') ? t.wikimedia_commons : undefined,
      refs,
    };
  }).filter((r) => inArea(r.ll));
}

// ---- merging and photos -------------------------------------------------------------------------------------------
function merge(lists) {
  const kept = [], byRef = new Map(), grid = new Map();
  const cell = (p) => `${Math.round(p[0] * 200)},${Math.round(p[1] * 100)}`;
  for (const list of lists) for (const r of list) {
    let into = r.refs.map((x) => byRef.get(x)).find(Boolean);
    if (!into) {
      const [a, b] = cell(r.ll).split(',').map(Number);
      for (let i = -1; i <= 1 && !into; i++) for (let j = -1; j <= 1 && !into; j++)
        into = (grid.get(`${a + i},${b + j}`) || []).find((k) => k.kindKey === r.kindKey && metres(k.ll, r.ll) < SAME_PLACE_M);
    }
    if (into) {
      for (const x of r.refs) if (!into.refs.includes(x)) into.refs.push(x);
      for (const f of ['name', 'about', 'file', 'grade', 'place']) if (!into[f] && r[f]) into[f] = r[f];
      if (!into.wikipedia && /wikidata\.org|openstreetmap\.org/.test(into.url) && r.url && !/openstreetmap\.org/.test(r.url)) into.url = r.url;
    } else {
      kept.push(r);
      const k = cell(r.ll); grid.set(k, [...(grid.get(k) || []), r]);
    }
    for (const x of r.refs) if (!byRef.has(x)) byRef.set(x, into || r);
  }
  return kept;
}
const FREE = /^(CC BY(-SA)? \d\.\d( [a-z]{2})?|CC0( 1\.0)?|Public domain)$/i;
const strip = (s) => (s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
async function photos(records) {
  const withFile = records.filter((r) => r.file);
  for (let i = 0; i < withFile.length; i += 50) {
    const batch = withFile.slice(i, i + 50);
    const j = await getJson('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
      action: 'query', titles: batch.map((r) => r.file).join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '1280', format: 'json' }));
    const norm = new Map((j.query?.normalized || []).map((n) => [n.from, n.to]));
    const pages = new Map(Object.values(j.query?.pages || {}).map((p) => [p.title, p]));
    for (const r of batch) {
      const ii = pages.get(norm.get(r.file) || r.file)?.imageinfo?.[0];
      const m = ii?.extmetadata || {};
      const license = strip(m.LicenseShortName?.value), artist = strip(m.Artist?.value).slice(0, 80);
      // the author must be a name: a CC BY photo whose author field cleans to nothing (a page's style rules, a bare
      // address, a file name) is left out, as on every other layer (scripts/app/artist.test.mjs DB-ART-05)
      const named = artist && cleanArtist(artist, ii?.descriptionurl) !== fallbackArtist(ii?.descriptionurl);
      if (ii && FREE.test(license) && (named || !/^CC BY/i.test(license)))
        r.photos = [{ src: ii.thumburl || ii.url, page: ii.descriptionurl, license, artist: artist || 'Unknown', title: r.file.replace(/^File:/, '') }];
    }
    await sleep(400);
  }
}

// ---- run ----------------------------------------------------------------------------------------------------------
const byLayer = new Map();
for (const kind of kinds) {
  const w = (await wikidata(kind)).map((r) => ({ ...r, kindKey: kind.key }));
  await sleep(1000);
  const l = (await listed(kind)).map((r) => ({ ...r, kindKey: kind.key }));
  const o = osm(kind).map((r) => ({ ...r, kindKey: kind.key }));
  const merged = merge([w, l, o]);
  console.log(`${kind.key}: wikidata ${w.length}, listed ${l.length}, openstreetmap ${o.length} -> ${merged.length} places`);
  byLayer.set(kind.layer, [...(byLayer.get(kind.layer) || []), ...merged.map((r) => ({ ...r, access: kind.access }))]);
}
for (const [layer, recs] of byLayer) {
  await photos(recs);
  const out = recs.map((r) => {
    const near = r.place?.split(',')[0] || nearestPlace(r.ll);
    // a name that is only the kind ("Pinfold", "The Stocks") says where it is too
    const is = KINDS.find((k) => k.key === r.kindKey)?.is;
    const bare = !!(r.name && is && new RegExp(`^(?:the |old |former |remains of )?(?:${is.source.replace(/^\^/, '')})$`, 'i').test(r.name.trim()));
    const name = !r.name ? [r.kind, near].filter(Boolean).join(', ') : bare && near ? `${r.name}, ${near}` : r.name;
    // Victorian and Edward VIII post boxes are the rare ones (about 3,500 and 130 of 21,000 still in the street)
    const top = r.photos || r.wikipedia || /^(I|II\*|A)$/.test(r.grade || '') || /^(Victorian|Edward VIII) post box$/.test(r.kind);
    return {
      // line breaks and other control characters in OpenStreetMap's inscriptions become spaces (the app refuses them)
      name: clean(name), ll: r.ll, kind: r.kind, place: clean(r.place), about: clean(r.about), url: r.url, grade: r.grade, access: r.access,
      tier: top ? 1 : 2, photos: r.photos || [], src: r.refs.join('; '), fetched,
    };
  });
  const file = path.join(OUT, `${layer}.json`);
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(`${layer}: ${out.length} places, ${out.filter((r) => r.tier === 1).length} highlights, ${out.filter((r) => r.photos.length).length} with photos -> ${file}`);
}
