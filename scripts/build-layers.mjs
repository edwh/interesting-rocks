// Build data/layers/<key>.json and the data/layers.json manifest from the layer sources.
// Goldsworthy comes from data/sites.json; other layers from scripts/work/layers/<key>.json, which the
// fetch scripts in scripts/layers/<key>/ write. Hand corrections live in scripts/layers/overrides.json,
// keyed by the record's source id (src) or id, so they survive a re-run of the fetch.
// Every record has a tier: 1 for highlights, 2 for the rest. Curated layers are all highlights.
import fs from 'fs';
import { stableId } from './layers/stable-id.mjs';
import { isFuller } from './layers/fuller.mjs';

const REGIONS = ['Scotland', 'North East', 'North West', 'Yorkshire', 'Midlands', 'Wales', 'East of England',
  'London', 'South East', 'South West', 'Northern Ireland', 'Ireland'];
const OLD_REGION = {
  'Edinburgh & Lothians': 'Scotland', 'Dumfries & Galloway': 'Scotland', 'Northumberland': 'North East',
  'Tyne & Wear': 'North East', 'County Durham': 'North East', 'Cumbria & borders': 'North West',
  'Lancashire': 'North West', 'North Yorkshire': 'Yorkshire', 'West Yorkshire': 'Yorkshire',
};
// Photo licences we may reuse: CC BY and CC BY-SA (any version, optionally ported), CC0, public domain.
// Anything else (NC, ND, all rights reserved, fair use) is dropped, as is a CC photo with no named author.
const FREE = /^(CC BY(-SA)? \d\.\d( [a-z]{2})?|CC0( 1\.0)?|Public domain( mark)?|PD-\w+)$/i;
const NEEDS_AUTHOR = /^CC BY/i;
// Geograph asks reusers not to hotlink: use a Commons copy (scripts/photos/geograph.mjs finds them)
// or our own copy in data/photos/geograph; a Geograph photo with neither is dropped.
const geoMirrors = fs.existsSync('scripts/layers/geograph-mirrors.json')
  ? JSON.parse(fs.readFileSync('scripts/layers/geograph-mirrors.json', 'utf8')) : {};
const geoUnhosted = new Set();
function hostPhoto(p) {
  let host = '';
  try { host = new URL(p.src).hostname; } catch { return p; }
  if (!host.endsWith('geograph.org.uk')) return p;
  const id = /geograph\.org\.uk\/photo\/(\d+)/.exec(p.page || '')?.[1];
  if (id && geoMirrors[id]) return { ...geoMirrors[id], artist: geoMirrors[id].artist || p.artist, date: p.date };
  if (id && fs.existsSync(`data/photos/geograph/${id}.jpg`)) return { ...p, src: `data/photos/geograph/${id}.jpg` };
  geoUnhosted.add(id || p.page);
  return null;
}
// Proof of life: the latest date we have evidence a place still exists. Evidence is the date a photo was
// taken (scripts/photos/dates.mjs looks these up on Commons) or an OpenStreetMap survey date
// (check_date, check_date:*, survey:date), read from the extract index. Upload and edit dates don't count.
const photoDates = fs.existsSync('scripts/work/raw/photo-dates.json') ? JSON.parse(fs.readFileSync('scripts/work/raw/photo-dates.json', 'utf8')) : {};
const commonsTitle = page => { const m = /commons\.wikimedia\.org\/wiki\/(File:[^?#]+)/.exec(page || ''); return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null; };
const osmSurveyed = new Map();
if (fs.existsSync('scripts/work/raw/osm/poi.jsonl')) {
  for (const line of fs.readFileSync('scripts/work/raw/osm/poi.jsonl', 'utf8').split('\n')) {
    if (!line.includes('check_date') && !line.includes('survey:date')) continue;
    const e = JSON.parse(line);
    const d = Object.entries(e.tags).filter(([k]) => k === 'survey:date' || k === 'check_date' || k.startsWith('check_date:'))
      .map(([, v]) => (/^(\d{4})(-\d{2})?(-\d{2})?/.exec(v) || [])[0]).filter(Boolean).sort().pop();
    if (d) osmSurveyed.set(`osm ${e.type} ${e.id}`, d);
  }
}
const seenStats = {};
const ACCESS = new Set(['open', 'limited', 'gone', 'unknown']);
// Places a source marks as not open to the public (OSM access=private or no) are left off the map.
const privateDropped = {};
const KEEP = ['id', 'cat', 'name', 'artist', 'author', 'group', 'year', 'll', 'approx', 'place', 'region', 'access',
  'kind', 'count', 'about', 'note', 'url', 'grid', 'grade', 'tier', 'wikidata', 'src', 'fetched', 'photos', 'seen', 'seenBy'];
// Big layers ship compact records: the source id is the record id, the date is in the manifest,
// and the link and type are rebuilt in the app from the layer's "urls" and "kinds".
const COMPACT_DROP = ['cat', 'src', 'fetched', 'region', 'tier'];
const readOverrides = f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
const overrides = readOverrides('scripts/layers/overrides.json');
// The corrections people sent and the owner accepted (docs/app/design/server.md 8.3, decision I-97): the server's whole list,
// which the automatic update keeps out of git (scripts/checker/lib/places.mjs), laid over the ones made by hand.
for (const [key, entries] of Object.entries(readOverrides('scripts/layers/overrides.live.json'))) {
  overrides[key] ||= {};
  for (const [k, o] of Object.entries(entries)) {
    const hand = overrides[key][k];
    const notes = [hand?.addNote, o.addNote].filter(Boolean).join(' ');
    overrides[key][k] = { ...hand, ...o, ...(notes ? { addNote: notes } : {}) };
  }
}
// Places added through the app (docs/app/design/new-places.md 5.3), keyed by their permanent id "ir-" + the
// proposal's id, written by scripts/layers/apply-corrections.mjs from the server's export. Each is one more source of
// its layer, added after the layer's own sources and claims, never claimed by another layer, published under CC0.
// The automatic update keeps the server's whole list in app-places.live.json, out of git (scripts/checker/lib/places.mjs): where
// there is one, it is used instead.
const APP_FILE = ['scripts/layers/app-places.live.json', 'scripts/layers/app-places.json'].find(f => fs.existsSync(f));
const appPlaces = APP_FILE ? JSON.parse(fs.readFileSync(APP_FILE, 'utf8')) : {};
const appMerged = {}; // an added place a source now lists -> that record's id (build/app-merged.json, for aliases.mjs)
const APP_SRC = 'interesting-rocks ';
const APP_ATTRIBUTION = 'Places added through Interesting Rocks (CC0).';
const APP_SAME_PLACE_M = 50;
const appFor = key => Object.entries(appPlaces).filter(([, p]) => p && p.layer === key)
  .map(([id, p]) => ({ id, name: p.name, ll: p.ll, about: p.about, src: APP_SRC + id, fetched: p.added, photos: [], _app: true }));

const config = JSON.parse(fs.readFileSync('scripts/layers.config.json', 'utf8'));
const used = new Set();
// Curated places, so bulk layers can drop their copies of the same thing.
const curatedRefs = new Set();
const curatedPlaces = [];
const refsOf = r => [...String(r.src || '').matchAll(/(osm (?:node|way|relation) \d+|wikidata Q\d+|openplaques \d+|nhle \d+|hes LB\d+|cadw \d+|mss [^\s;]+)/g)].map(m => m[1])
  .concat(r.wikidata ? ['wikidata ' + r.wikidata] : []);
const words = n => new Set(String(n).toLowerCase().match(/[a-z]{4,}/g) || []);
function metres(a, b) {
  const R = 6371000, toRad = x => x * Math.PI / 180;
  const dLat = toRad(b[0] - a[0]), dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Same source id always counts; the nearby-and-same-name test only for layers that ask for it ("dedupe": "near").
function duplicateOfCurated(r, layer) {
  if (refsOf(r).some(x => curatedRefs.has(x))) return true;
  if (layer.dedupe !== 'near') return false;
  const w = words(r.name);
  return curatedPlaces.some(c => Math.abs(c.ll[0] - r.ll[0]) < 0.002 && metres(c.ll, r.ll) < 100 && [...words(c.name)].some(x => w.has(x)));
}
const dropped = {};
const replaced = {}; // kept for its id, but shown from a fuller record of the same place
const carried = {};
const leftOut = {};
// Where each source record ended up: "nhle 1281479" -> the id of the place that holds it or took its place. Written to
// build/ref-homes.json for scripts/layers/aliases.mjs, which leads old ids to their place's new one.
const refHomes = {};
const home = (r, id) => { for (const x of refsOf(r)) refHomes[x] ??= id; };
// The photos of a record that we may show: hosted (Geograph copies), freely licensed, with a named author where the
// licence needs one.
const freePhotos = list => (list || []).map(p => p && p.src && p.page ? hostPhoto(p) : null)
  .filter(p => p && FREE.test((p.license || '').trim()) && !(NEEDS_AUTHOR.test(p.license) && !(p.artist || '').trim() || /^unknown$/i.test((p.artist || '').trim()) && NEEDS_AUTHOR.test(p.license)))
  .map(p => ({ src: p.src, page: p.page, license: p.license.trim(), artist: (p.artist || 'Unknown').slice(0, 80), title: p.title || '', date: p.date || photoDates[commonsTitle(p.page)] || undefined }));

// A layer built from several sources (Wikidata and OpenStreetMap, say) shows a place once, from the record that says most
// about it (scripts/layers/fuller.mjs), under the first source's id, so that people's marks stay on it whichever record is
// fuller this week. A later record is the same place when it shares a source id with an earlier source's record, or, for
// "dedupe": "near" layers, sits within 100 m of one whose name contains every distinctive word of the
// shorter name ("Robin Hood" and "Statue of Robin Hood", but not "Watt a Clever Cow" and "Statue of James Watt").
const GENERIC = new Set(['statue', 'sculpture', 'memorial', 'monument', 'figure', 'artwork', 'bust', 'with', 'from']);
const sameName = (a, b) => {
  const [x, y] = [a, b].map(n => new Set([...words(n)].filter(w => !GENERIC.has(w))));
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  // A name with nothing distinctive ("War memorial", "Statue") matches anything this close.
  return small.size === 0 || [...small].every(w => big.has(w));
};
// Within a layer, a shared photo also marks the same place (a merged record lists the photos it absorbed).
const photoRefsOf = r => [...String(r.src || '').matchAll(/(geograph \d+|commons File:[^;+]+?\.(?:jpe?g|png|tiff?|gif))/gi)].map(m => m[1].trim());
function withinLayerDedupe(layer) {
  const refFrom = new Map(), grid = new Map();
  const cell = (lat, lon) => `${Math.round(lat * 200)},${Math.round(lon * 100)}`;
  // Returns the earlier record this one duplicates, or null.
  const seen = r => {
    const refs = refsOf(r).concat(photoRefsOf(r));
    let dup = refs.map(x => refFrom.get(x)).find(c => c && c._from !== r._from) || null;
    if (!dup && layer.dedupe === 'near') {
      // "dedupeRadius" widens the test, and "dedupeAnyName" drops the name test (one Green Man per church).
      const radius = layer.dedupeRadius || 100, named = layer.dedupeAnyName ? () => true : sameName;
      // "dedupeWide" allows a larger radius for a source with rough positions, against kept records with a given field
      // (Historic England places some milestones only to 100 m; the Society records which stones are listed).
      const wide = layer.dedupeWide && new RegExp(layer.dedupeWide.src).test(r.src || '') ? layer.dedupeWide : null;
      const fits = c => metres(c.ll, r.ll) < radius || (wide && c[wide.needs] && metres(c.ll, r.ll) < wide.radius);
      const [la, lo] = [Math.round(r.ll[0] * 200), Math.round(r.ll[1] * 100)];
      // Cells are about 550 m by 650 m, so the ring of cells around this one reaches well past either radius.
      for (let a = -1; a <= 1 && !dup; a++) for (let b = -1; b <= 1 && !dup; b++) {
        dup = (grid.get(`${la + a},${lo + b}`) || []).find(c => c._from !== r._from && fits(c) && named(c.name, r.name)) || null;
      }
    }
    if (dup) return dup;
    refs.forEach(x => refFrom.has(x) || refFrom.set(x, r));
    const k = cell(...r.ll);
    grid.set(k, [...(grid.get(k) || []), r]);
    return false;
  };
  // The fuller record stands in for the kept one from here on: found by either's references, and near either's place.
  seen.replace = (kept, r) => {
    const refs = [...refsOf(kept), ...photoRefsOf(kept), ...refsOf(r), ...photoRefsOf(r)];
    for (const x of refs) if (!refFrom.has(x) || refFrom.get(x) === kept) refFrom.set(x, r);
    for (const [k, list] of grid) if (list.includes(kept)) grid.set(k, list.map(c => (c === kept ? r : c)));
    const k = cell(...r.ll);
    if (!(grid.get(k) || []).includes(r)) grid.set(k, [...(grid.get(k) || []), r]);
  };
  return seen;
}

// Ids must survive a re-scan: stableId is in scripts/layers/stable-id.mjs, which apply-corrections.mjs reads too.
const problems = [];
const manifest = [];

function regionFor(r) {
  if (!r.region) return undefined;
  if (REGIONS.includes(r.region)) return r.region;
  if (OLD_REGION[r.region]) return OLD_REGION[r.region];
  if (r.region === 'South of England') return r.ll[1] > -0.5 && r.ll[0] > 51.6 ? 'East of England' : 'South East';
  problems.push(`${r.cat}/${r.id}: unknown region ${r.region}`);
  return 'South East';
}

function load(layer, withApp = false) {
  const app = withApp ? appFor(layer.key) : [];
  if (layer.key === 'goldsworthy') {
    return JSON.parse(fs.readFileSync('data/sites.json', 'utf8')).map(s => ({ ...s, artist: 'Andy Goldsworthy' })).concat(app);
  }
  const files = (layer.sources || [layer.key]).map(k => `scripts/work/layers/${k}.json`);
  return files.flatMap((f, from) => {
    if (!fs.existsSync(f)) { problems.push(`${layer.key}: no source file ${f} (run its fetch script)`); return []; }
    return JSON.parse(fs.readFileSync(f, 'utf8')).map(r => ({ ...r, _from: from }));
  }).concat((claimed[layer.key] || []).map(r => ({ ...r, _from: files.length })))
    .concat(app.map(r => ({ ...r, _from: files.length + 1 })));
}

// A layer can collect matching places from other layers ("claims"): a war memorial recorded as public art,
// a listed building or a plaque moves to the war memorials layer, so it shows once, in the layer it belongs
// to. A place is claimed when its name matches, or when one of the layer's own sources has the same record.
const claimed = {};
const claimRules = config.filter(l => l.claims).map(l => ({
  // "refs": false claims by name only: a list entry can be a whole building that merely includes what the layer holds
  // (a house listed "with sundial"), so sharing its number with the sundial is not enough to move the house.
  to: l.key, from: new Set(l.claims.from), re: new RegExp(l.claims.name, 'i'), refs: l.claims.refs === false ? new Set() : new Set(load(l).flatMap(refsOf)),
}));
const claimCount = {};
function claimFor(key, r) {
  for (const c of claimRules) {
    if (c.from.has(key) && (c.re.test(r.name) || refsOf(r).some(x => c.refs.has(x)))) return c.to;
  }
  return null;
}

function compact(layer, r) {
  for (const k of COMPACT_DROP) delete r[k];
  for (const [prefix, base] of Object.entries(layer.urls || {})) {
    if (r.id.startsWith(prefix) && r.url === base + r.id.slice(prefix.length)) delete r.url;
  }
  if (layer.kinds && r.kind === layer.kinds[r.grade]) delete r.kind;
  if (!r.photos.length) delete r.photos;
  if (r.access === (layer.defaultAccess || 'open')) delete r.access;
  return r;
}

// Corrections are keyed by the record's src, its source id, or the id the app shows (which is what
// scripts/layers/apply-corrections.mjs writes). A key that more than one record answers to would change places nobody
// reviewed (30 Goldsworthy sheepfolds share one src: security review F67), so the build stops and names it. Two
// entries that one record answers to (one under its src, one under its id) are merged, the older first, so that the
// newer does not hide the older (F68).
function overrideFinder(layer, fix, raws) {
  if (!fix || !Object.keys(fix).length) return () => undefined;
  const keysOf = raw => [...new Set([raw.src, raw.id, !layer.curated && stableId(raw)]
    .filter(k => k !== undefined && k !== null && k !== '' && k !== false).map(String)
    .filter(k => Object.prototype.hasOwnProperty.call(fix, k) && fix[k] && typeof fix[k] === 'object'))];
  const count = new Map();
  for (const raw of raws) for (const k of keysOf(raw)) count.set(k, (count.get(k) || 0) + 1);
  const shared = [...count].filter(([, n]) => n > 1);
  if (shared.length) {
    throw new Error(`${layer.key}: ${shared.map(([k, n]) => `the correction under "${k}" would change ${n} records`).join('; ')}. ` +
      'Key each correction in scripts/layers/overrides.json by the one record it is for (its id on the map).');
  }
  return raw => {
    const entries = keysOf(raw).map(k => fix[k]);
    if (entries.length <= 1) return entries[0];
    const sorted = [...entries].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const notes = [...new Set(sorted.map(o => o.addNote).filter(Boolean))];
    const merged = Object.assign({}, ...sorted);
    if (notes.length) merged.addNote = notes.join(' ');
    return merged;
  };
}

for (const layer of config) {
  const out = [];
  const fix = overrides[layer.key] || {};
  // several sources, or places claimed from another layer, can hold the same place twice
  const seenInLayer = (layer.sources || []).length > 1 || layer.claims ? withinLayerDedupe(layer) : Object.assign(() => null, { replace() {} });
  const builtFrom = new Map(); // a kept record -> the record written out, so a dropped copy's photos can join it
  // "leaveOutWithSociety" (a test of src): records left out altogether, not only the copies, once the Milestone Society's
  // are in the layer. It names OpenStreetMap's. Its licence asks that a list topped up from it be shared under the same
  // licence, and the Society's list is not ours to share: this is the example the OpenStreetMap Foundation's Collective
  // Database guideline gives, a private list filled out from OpenStreetMap with the duplicates taken out.
  const notWithSociety = layer.leaveOutWithSociety && load(layer).some(r => /^mss /.test(r.src || '')) ? new RegExp(layer.leaveOutWithSociety) : null;
  let appCount = 0;
  const raws = load(layer, true);
  const fixFor = overrideFinder(layer, fix, raws);
  for (const raw of raws) {
    const o = fixFor(raw);
    if (o && o.hide) continue;
    const { addNote, by, date, from, ...ofields } = o || {};
    const r = { ...raw, ...ofields, cat: layer.key };
    if (addNote) r.note = [raw.note, addNote].filter(Boolean).join(' ');
    if (r.access === 'private') { privateDropped[layer.key] = (privateDropped[layer.key] || 0) + 1; continue; }
    if (!r.name || !Array.isArray(r.ll) || r.ll.length !== 2 || !r.ll.every(Number.isFinite)) {
      problems.push(`${layer.key}/${r.id}: missing name or position, skipped`); continue;
    }
    const [lat, lon] = r.ll;
    if (lat < 49.8 || lat > 61 || lon < -10.7 || lon > 2) { problems.push(`${layer.key}/${r.id}: outside UK/Ireland, skipped`); continue; }
    r.ll = [+lat.toFixed(5), +lon.toFixed(5)];
    if (raw._app) {
      // The reviewer chose its layer: never claimed. A record of the layer's own sources this close with the same
      // name means a source now lists the place: the added one is left out, and phones relink by the alias.
      const other = out.find(c => metres(c.ll, r.ll) < APP_SAME_PLACE_M && sameName(c.name, r.name));
      if (other) {
        appMerged[raw.id] = other;
        console.log(`!! app place ${raw.id} is now ${other.id}: add "${raw.id}": "${other.id}" to scripts/layers/id-aliases.json`);
        continue;
      }
    }
    const to = raw._app ? null : claimFor(layer.key, r);
    if (to) {
      if (manifest.some(m => m.key === to)) throw new Error(`${to} claims from ${layer.key}, so it must come after it in layers.config.json`);
      (claimed[to] ||= []).push({ ...raw, ...(o || {}) });
      claimCount[`${to} from ${layer.key}`] = (claimCount[`${to} from ${layer.key}`] || 0) + 1;
      continue;
    }
    // A fuller record of a place an earlier source has: it takes that record's place, and its id.
    let instead = null;
    if (layer.curated) { refsOf(r).forEach(x => curatedRefs.add(x)); curatedPlaces.push(r); }
    else if (!raw._app && duplicateOfCurated(r, layer)) { (dropped[layer.key] ||= []).push(r.name); continue; }
    else if (!raw._app) {
      const kept = seenInLayer(r);
      const rec = kept && builtFrom.get(kept);
      // Two that only stand near each other under other names (one Green Man per church) may be two things: the first stays.
      const surely = kept && (refsOf(r).concat(photoRefsOf(r)).some(x => refsOf(kept).concat(photoRefsOf(kept)).includes(x)) || sameName(kept.name, r.name));
      if (rec && surely && !fix[rec.id] && !fix[kept.src] && isFuller(r, kept, x => freePhotos(x.photos).length)) {
        instead = { kept, rec };
        (replaced[layer.key] ||= []).push(`${kept.name} (now from ${String(r.src).split(';')[0]})`);
        // Both sources' references stay on the record: they say where it came from, and find it at the next refresh. It
        // counts as the first source's from here on, so that the later source's other copies of the place are still copies.
        r.src = [r.src, kept.src].filter(Boolean).join('; ');
        r._from = kept._from;
      } else if (kept) {
        (dropped[layer.key] ||= []).push(r.name);
        if (builtFrom.has(kept)) home(r, builtFrom.get(kept).id);
        // A dropped copy's photos join the kept record (up to four). They are credited one by one under their own
        // licences, which do not depend on the source that listed the place.
        // A layer that asks for it ("dedupePhotos": true) joins them to the ones there are; elsewhere a record without a
        // photo takes them.
        const into = builtFrom.get(kept) && (layer.dedupePhotos || !builtFrom.get(kept).photos.length) ? builtFrom.get(kept) : null;
        if (into) {
          const have = new Set(into.photos.map(p => p.page));
          const more = freePhotos(r.photos).filter(p => !have.has(p.page));
          if (more.length) { into.photos = [...into.photos, ...more].slice(0, 4); into.tier = 1; carried[layer.key] = (carried[layer.key] || 0) + 1; }
        }
        continue;
      }
    }
    if (notWithSociety && !raw._app && notWithSociety.test(r.src || '')) { leftOut[layer.key] = (leftOut[layer.key] || 0) + 1; continue; }
    r.region = regionFor(r);
    if (layer.accessMap?.[r.access]) r.access = layer.accessMap[r.access];
    if (!ACCESS.has(r.access)) r.access = layer.defaultAccess || 'open';
    let photos = freePhotos(r.photos);
    // The newest dated photo is the proof of life, so make sure it is among the four shown.
    const newest = photos.reduce((b, p, i) => (p.date && (b < 0 || p.date > photos[b].date) ? i : b), -1);
    if (newest >= 4) photos = [...photos.slice(0, 3), photos[newest]];
    r.photos = photos.slice(0, 4);
    const evidence = [
      ...r.photos.filter(p => p.date).map(p => [p.date, 'photo']),
      ...refsOf(r).filter(x => osmSurveyed.has(x)).map(x => [osmSurveyed.get(x), x]),
    ].sort((a, b) => (a[0] < b[0] ? 1 : -1));
    if (evidence.length) { r.seen = evidence[0][0]; r.seenBy = evidence[0][1]; }
    const st = (seenStats[layer.key] ||= { n: 0, seen: 0, recent: 0 });
    st.n++;
    if (r.seen) { st.seen++; if (+r.seen.slice(0, 4) >= new Date().getFullYear() - 10) st.recent++; }
    let id = (!layer.curated && stableId(r)) || String(r.id || r.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (instead) id = instead.rec.id;
    else if (used.has(id)) id = `${layer.key}-${id}`;
    for (let n = 2; !instead && used.has(id); n++) id = id.replace(/-\d+$/, '') + '-' + n;
    used.add(id);
    // An ir- id belongs to a place added through the app only: from any other source it would take that place's
    // marks and visits, so the build stops.
    if (id.startsWith('ir-') && !(raw._app && id === raw.id)) throw new Error(`${layer.key}: the record ${r.name} would get the id ${id}, which only a place added through the app may have`);
    if (raw._app) appCount++;
    r.id = id;
    // A place added through the app is a highlight, reviewed yet or not (decision I-92: everything is reviewed after it is
    // shown): "Highlights only" is on by default, and would otherwise hide it from its sender and from nearly everybody
    // until the review (new-places.md 5.3).
    r.tier = layer.curated || raw._app ? 1 : (r.tier || (r.photos.length ? 1 : 2));
    const rec = {};
    for (const k of KEEP) if (r[k] !== undefined && r[k] !== null && r[k] !== '') rec[k] = r[k];
    if (instead) {
      if (layer.dedupePhotos || !rec.photos.length) {
        const have = new Set(rec.photos.map(p => p.page));
        rec.photos = [...rec.photos, ...instead.rec.photos.filter(p => !have.has(p.page))].slice(0, 4);
        if (rec.photos.length) rec.tier = 1;
      }
      rec.tier = Math.min(rec.tier, instead.rec.tier); // a highlight stays one
      // in place, so that later duplicates of either record find it
      for (const k of Object.keys(instead.rec)) delete instead.rec[k];
      Object.assign(instead.rec, rec);
      builtFrom.set(r, instead.rec);
      seenInLayer.replace(instead.kept, r);
      home(r, id);
      continue;
    }
    out.push(rec);
    builtFrom.set(r, rec);
    home(r, id);
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  // The day a place was added through the app is not a fetch of the layer's sources.
  const fetched = out.filter(r => !String(r.src || '').startsWith(APP_SRC)).map(r => r.fetched).filter(Boolean).sort().pop();
  const photos = out.filter(r => r.photos.length).length;
  // One file per interest tier, so the app loads the highlights first and the rest only when asked.
  const files = [];
  for (const tier of [1, 2]) {
    const recs = out.filter(r => r.tier === tier);
    if (!recs.length) continue;
    const file = `data/layers/${layer.key}-${tier}.json`;
    fs.writeFileSync(file, JSON.stringify(layer.compact ? recs.map(r => compact(layer, { ...r })) : recs));
    files.push({ tier, file, count: recs.length });
  }
  // A layer with no places (the Milestone Society's own layers in a build without its records, as the app's) is left out.
  if (!out.length) continue;
  const { sources, withoutSociety, ...meta } = layer;
  // The milestones layer's words name the Society; a build without its records (the app's) uses the words from before.
  if (withoutSociety && !out.some(r => String(r.id).startsWith('mss-'))) Object.assign(meta, withoutSociety);
  // "{revised}" in a credit becomes the range of the revision dates its records carry (the Milestone Society asks that
  // the revision date of the data used is shown). The dates are not published per place.
  if (meta.attribution?.includes('{revised}')) {
    const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const dates = [...new Set(load(layer).map(r => r.revised).filter(Boolean))].sort();
    meta.attribution = meta.attribution.replace('{revised}', !dates.length ? 'date unknown'
      : dates.length === 1 ? day(dates[0]) : `between ${day(dates[0])} and ${day(dates.at(-1))}`);
  }
  if (appCount) meta.attribution = [meta.attribution, APP_ATTRIBUTION].filter(Boolean).join(' ');
  manifest.push({ ...meta, files, count: out.length, photos, ...(fetched ? { fetched } : {}) });
}
fs.writeFileSync('data/layers.json', JSON.stringify(manifest, null, 1));
for (const old of fs.readdirSync('data/layers')) {
  if (!manifest.some(m => m.files.some(f => f.file === 'data/layers/' + old))) fs.unlinkSync('data/layers/' + old);
}
for (const m of manifest) {
  console.log(`${m.key.padEnd(15)} ${String(m.count).padStart(6)} places, ${m.photos} with photos; ` +
    m.files.map(f => `tier ${f.tier}: ${f.count} (${Math.round(fs.statSync(f.file).size / 1024)} KB)`).join(', '));
}
// The sources register, rewritten on every build so it always matches the data.
// Which OpenStreetMap extract the OSM-based layers were last read from (scripts/osm/osm_extract.py).
function osmNote() {
  const f = 'scripts/work/raw/osm/poi.meta.json';
  if (!fs.existsSync(f)) return [];
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  return [`OpenStreetMap data is read from the Geofabrik United Kingdom extract (${m.extract}), data as of ${m.data_as_of}`,
    `(MD5 ${m.md5}), through \`scripts/osm/osm_extract.py\`, which keeps the tags listed in \`scripts/osm/filters.txt\`.`,
    'Refresh it with `scripts/osm/fetch-extract.sh && python3 scripts/osm/osm_extract.py build` before re-running the OSM-based layers.', ''];
}
const md = ['# Layer sources', '',
  'Rewritten by `node scripts/build-layers.mjs`; do not edit by hand. To refresh a layer, run its fetch commands, then the build.',
  'Hand corrections that must survive a refresh go in `scripts/layers/overrides.json`, keyed by layer and then by the record\'s `src` or `id`',
  '(for example `{"listed": {"nhle 1234567": {"hide": true}}}`).', '',
  ...osmNote(), '| Layer | Places | Highlights | Last fetched | Licence |', '|---|---|---|---|---|',
  ...manifest.map(m => `| ${m.name} | ${m.count} | ${m.files.find(f => f.tier === 1)?.count || 0} | ${m.fetched || 'n/a'} | ${m.licence || ''} |`), ''];
for (const m of config) {
  const built = manifest.find(x => x.key === m.key);
  md.push(`## ${m.name} (\`${m.key}\`)`, '', m.description, '',
    `- Source: ${m.source}`, `- Licence: ${m.licence}`, ...(m.attribution ? [`- Attribution: ${m.attribution}`] : []),
    `- Fetch: ${[].concat(m.fetch || (m.key === 'goldsworthy' ? 'see README (scripts/sites.mjs ... scripts/curate.mjs)' : 'none')).map(c => '`' + c + '`').join(', then ')}`,
    `- Work files: ${(m.sources || [m.key]).map(k => '`scripts/work/layers/' + k + '.json`').join(', ')}`,
    !built ? '- Built: none in this build (no source file, or no places)'
      : `- Built: ${built.count} places (${built.files.map(f => `tier ${f.tier}: ${f.count}`).join(', ') || 'no data yet'}), ${built.photos} with photos${built.fetched ? ', fetched ' + built.fetched : ''}`,
    `- Proof of life: ${seenStats[m.key]?.seen || 0} places have a last-seen date (dated photo or OSM survey), ${seenStats[m.key]?.recent || 0} within the last 10 years`, '');
}
fs.writeFileSync('scripts/layers/SOURCES.md', md.join('\n'));
fs.mkdirSync('build', { recursive: true });
fs.writeFileSync('build/ref-homes.json', JSON.stringify(refHomes));
fs.writeFileSync('build/app-merged.json', JSON.stringify(Object.fromEntries(Object.entries(appMerged).map(([id, r]) => [id, r.id]))));

if (geoUnhosted.size) console.log(`${geoUnhosted.size} Geograph photos dropped because they are not hosted yet (run node scripts/photos/geograph.mjs)`);
for (const [k, n] of Object.entries(claimCount)) console.log(`${k}: moved ${n}`);
for (const [k, n] of Object.entries(privateDropped)) console.log(`${k}: left out ${n} not open to the public`);
for (const [k, s] of Object.entries(seenStats)) console.log(`${k}: last seen date for ${s.seen} of ${s.n} (${s.recent} within 10 years)`);
for (const [k, n] of Object.entries(leftOut)) console.log(`${k}: left out ${n} that may not stand beside the Milestone Society's records (leaveOutWithSociety)`);
for (const [k, n] of Object.entries(carried)) console.log(`${k}: photos of dropped duplicates added to ${n} kept places`);
for (const [k, n] of Object.entries(replaced)) console.log(`${k}: ${n.length} places shown from a fuller record of the same place: ${n.slice(0, 8).join('; ')}`);
for (const [k, n] of Object.entries(dropped)) console.log(`${k}: dropped ${n.length} duplicates (of a curated place or an earlier source): ${n.slice(0, 8).join("; ")}`);
if (problems.length) console.log('\n' + problems.join('\n'));
