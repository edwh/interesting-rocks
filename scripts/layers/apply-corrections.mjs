// Merge a corrections file into scripts/layers/overrides.json, which corrects the map for everyone at the next
// build. The file comes from the website's "Share changes" button or from the app's server
// (rocks-server corrections-current, already accepted there; the daily update runs this on it, scripts/checker/lib/places.mjs).
// For a file from the website this is the approval step: read the summary it prints, and only then write.
//
// Usage: node scripts/layers/apply-corrections.mjs corrections-2026-12-01.json [--write] [--publish-notes]
//          [--overrides PATH] [--layers-dir DIR] [--max-move METRES] [--today YYYY-MM-DD]
//   Without --write it only prints what it would change.
//   Moved pins and places marked gone are applied; so are access, a few corrected fields (set) and hide. Notes stay
//   private unless --publish-notes is given, in which case each note is added to the place's note line with its
//   date (a note already there is not added again, so the same file can be applied twice).
//   --overrides  the overrides file to update (default scripts/layers/overrides.json)
//   --layers-dir the built layers, to warn about a place that is not in them (default data/layers)
//   --max-move   skip a change that moves a place further than this many metres (default: warn over 500 m, skip
//                over 50 km). The distance is measured from the built record's position when the layers folder has it,
//                never only from the file's own "from", which the person who reported can set to anything.
//   --unchecked-moves apply a move of a place that is not in the layers folder, whose distance can then only be
//                measured from the file's own "from" (by default such a move is skipped)
//   --today      the date written on each correction (default the day it was decided, when the file says it, else the
//                file's export day)
//   --was        an overrides file the built layers already hold. A list that is applied whole each day starts from no
//                corrections, so without it a pin moved yesterday would look "already there", its correction would be left
//                out, and the next build would put the pin back (decision I-97)
//   --report     a file to write what became of each change to, in the file's order: [{ id, layer, done: ["to", "gone",
//                "access", "set.<field>", "note"], why? }]
// A correction is for the record its id names. A "src" that belongs to another record is refused; one that several
// records share is not used as the key. The key written is printed when it is not the id. An earlier correction stored
// under the record's other key (its id or its src) is merged into the new one, not left to hide or be hidden.
//   --app-places the file of places added through the app (default scripts/layers/app-places.json): a file from the
//                server with "places" (version 3) writes each one there by its ir- id, and "removed" deletes them
//                (docs/app/design/new-places.md 5.2); a file with neither never reads or writes it. The server
//                no longer writes either (decision I-92): the weekly run takes the places from
//                rocks-server places-current. Older files (version 3) are still read as before.
// Then rebuild: node scripts/build-layers.mjs
import fs from 'fs';
import path from 'path';
import { stableId } from './stable-id.mjs';

const VALUE_FLAGS = new Set(['--overrides', '--layers-dir', '--max-move', '--today', '--app-places', '--was', '--report']);
const argv = process.argv.slice(2);
const opts = {};
const plain = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const eq = a.indexOf('=');
  if (a.startsWith('--') && eq > 0 && VALUE_FLAGS.has(a.slice(0, eq))) opts[a.slice(0, eq)] = a.slice(eq + 1);
  else if (VALUE_FLAGS.has(a)) opts[a] = argv[++i];
  else if (a.startsWith('--')) opts[a] = true;
  else plain.push(a);
}
const file = plain[0];
if (!file) { console.log('Usage: node scripts/layers/apply-corrections.mjs FILE.json [--write] [--publish-notes]'); process.exit(1); }
const write = !!opts['--write'];
const uncheckedMoves = !!opts['--unchecked-moves'];
const notes = !!opts['--publish-notes'];
const OVERRIDES = opts['--overrides'] || 'scripts/layers/overrides.json';
const LAYERS_DIR = opts['--layers-dir'] || 'data/layers';
const maxMove = opts['--max-move'] !== undefined ? Number(opts['--max-move']) : null;
if (maxMove !== null && !(maxMove > 0)) { console.log('--max-move needs a number of metres'); process.exit(1); }
if (opts['--today'] !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(opts['--today'])) { console.log('--today needs YYYY-MM-DD'); process.exit(1); }
const APP_PLACES = opts['--app-places'] || 'scripts/layers/app-places.json';
const overrides = JSON.parse(fs.readFileSync(OVERRIDES, 'utf8'));
const { changes = [], exported, places: appAdded, removed: appRemoved } = JSON.parse(fs.readFileSync(file, 'utf8'));
const day = opts['--today'] || (exported || new Date().toISOString()).slice(0, 10);

const metres = (a, b) => {
  const R = 6371000, r = x => x * Math.PI / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The map's area (the build drops a place outside it).
const inArea = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= 49.8 && p[0] <= 61 && p[1] >= -10.7 && p[1] <= 2;
const isPos = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const LARGE_MOVE = 500;
const MOVED_BACK = 3;
const ACCESS = new Set(['open', 'limited', 'gone']);
const SET_FIELDS = { name: 400, kind: 400, year: 400, artist: 400, about: 1000 };

// The layers the site builds (a change for any other layer is refused, so a layer named "constructor" is not a layer).
let LAYER_KEYS = null;
const CURATED = new Set(); // curated layers keep readable ids, not ones made from their src (build-layers.mjs)
try {
  const cfg = JSON.parse(fs.readFileSync('scripts/layers.config.json', 'utf8'));
  if (Array.isArray(cfg)) LAYER_KEYS = new Set(cfg.map(l => l && l.key).filter(k => typeof k === 'string'));
  if (Array.isArray(cfg)) for (const l of cfg) if (l && l.curated && typeof l.key === 'string') CURATED.add(l.key);
} catch { /* no config: the layer is not checked */ }

// Words that are keys of every JS object, or that an absent value turns into when it is used as a key. Corrections
// are looked up in plain objects by src or id (build-layers.mjs), so a correction stored under one of these would
// be applied to every record that has no src, or never stored at all.
const BAD_KEY = /^(undefined|null|nan)$/i;
const badKey = k => typeof k !== 'string' || k === '' || BAD_KEY.test(k) || k in Object.prototype || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(k);

const hasOwn = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
// 2026-12-28 as people write it, 28 December 2026; anything else as it is.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const inWords = d => typeof d === 'string' && DAY.test(d) && MONTHS[+d.slice(5, 7) - 1] ? `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : d;
const WAS = opts['--was'] && fs.existsSync(opts['--was']) ? JSON.parse(fs.readFileSync(opts['--was'], 'utf8')) : {};

// Each layer's built records by id, with each one's position, name and src, and the ids of the records that carry each
// src (a compact layer's files carry none), read only when the folder holds the layer's files.
const builtCache = new Map();
function builtKeys(layer) {
  if (builtCache.has(layer)) return builtCache.get(layer);
  let names = [];
  try { names = fs.readdirSync(LAYERS_DIR).filter(n => n.startsWith(layer + '-') && /^\d+\.json$/.test(n.slice(layer.length + 1))); } catch { /* no folder */ }
  if (!names.length) { builtCache.set(layer, null); return null; }
  const ids = new Map();
  const srcs = new Map();
  for (const n of names) {
    let recs = [];
    try { recs = JSON.parse(fs.readFileSync(path.join(LAYERS_DIR, n), 'utf8')); } catch { /* unreadable: no keys */ }
    for (const r of Array.isArray(recs) ? recs : []) {
      if (!r || !r.id) continue;
      const info = { id: String(r.id), ll: isPos(r.ll) ? r.ll : null, name: typeof r.name === 'string' ? r.name : '', src: r.src ? String(r.src) : '' };
      ids.set(info.id, info);
      if (info.src) srcs.set(info.src, [...(srcs.get(info.src) || []), info.id]);
    }
  }
  // The built records as they are without the corrections they already hold.
  for (const [key, was] of Object.entries((hasOwn(WAS, layer) && WAS[layer]) || {})) {
    // A compact layer's files carry no src, so a correction kept under one is found by the id the build makes of it.
    for (const id of ids.has(key) ? [key] : srcs.get(key) || [stableId({ src: key })]) {
      const info = ids.get(id);
      if (!info) continue;
      if (isPos(was.ll) && isPos(was.from)) info.ll = was.from;
      if (was.name) info.name = '';
    }
  }
  const keys = { ids, srcs };
  builtCache.set(layer, keys);
  return keys;
}

// The ids the build can give a record whose stable id is sid: sid itself, or sid renamed by a clash ("plaques-op-1",
// "op-1-2").
const idOf = (sid, id, layer) => id === sid || id === `${layer}-${sid}` || new RegExp(`^(${layer}-)?${sid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+$`).test(id);

// The key a change is stored under, worked out from its id (security review F42, F67): { key } or { refuse: why }.
// The src is used only when it is known to be this record's alone, because the build looks it up first and applies
// it to every record that has it; else the id is the key.
function keyFor(c, built, curated) {
  const src = typeof c.src === 'string' && c.src ? c.src : '';
  const rec = built ? built.ids.get(c.id) : undefined;
  const sid = src && !curated ? stableId({ src }) : null;
  if (src) {
    const owners = built ? built.srcs.get(src) : undefined;
    if (owners && !owners.includes(c.id)) return { refuse: `its src "${src}" belongs to ${owners.join(', ')}, not to this record` };
    if (rec && rec.src && rec.src !== src) return { refuse: `its src "${src}" is not this record's ("${rec.src}")` };
    if (!owners && sid && !idOf(sid, c.id, c.layer)) return { refuse: `its src "${src}" names the record ${sid}, not this one` };
  }
  // A record whose id is shared by others of its source (the build gave them id-2, id-3) cannot be told apart by its
  // stable id: the build would change all of them.
  const shared = built && [...built.ids.keys()].some(id => id !== c.id && new RegExp(`^${c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+$`).test(id));
  if (src && built) {
    const owners = built.srcs.get(src) || [];
    const clash = sid && [...built.ids.keys()].some(id => id !== c.id && idOf(sid, id, c.layer));
    if (owners.length === 1 || (!owners.length && rec && !rec.src && !clash && sid)) return { key: src };
  }
  if (shared) return { refuse: `other records share its id ${c.id} (${c.id}-2 and so on), so the build could not tell them apart; correct it by hand` };
  return { key: c.id };
}
const HARD_MOVE = 50000; // the server refuses a move over 50 km as well, but by the file's own from
// The id the build makes from a name (build-layers.mjs, as the server's reports.Slug).
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// SD-6, as corrected by review round 2 (SL-03): text that becomes public is one line. A line break (line feed,
// carriage return, tab, vertical tab, form feed, U+0085, U+2028, U+2029), with the spaces around it, becomes one
// space, so the words either side stay apart (the server allows up to 8 line feeds in a note). The characters the
// server's HasControl refuses are removed: the other control characters, the direction-changing ones (U+061C,
// U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069) and the invisible ones (U+200B, U+2060, U+FEFF), with the
// other invisible operators and deprecated format characters (U+2061 to U+2064, U+206A to U+206F, U+FFF9 to U+FFFB)
// for files written by hand. The joiners U+200C and U+200D stay, as the server keeps them: emoji sequences and
// Persian and Indic words need them; so do the tag characters of flags such as Scotland's. clean is idempotent (a
// second pass finds nothing to change), so the F-1 "already there" check compares like with like.
// The classes are built from code point numbers so that no invisible character is written in this file.
const cls = list => '[' + list.map(x => Array.isArray(x) ? `${String.fromCodePoint(x[0])}-${String.fromCodePoint(x[1])}` : String.fromCodePoint(x)).join('') + ']';
const BREAK = cls([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029]);
const BREAKS = new RegExp(`[ ]*${BREAK}(?:${BREAK}|[ ])*`, 'gu');
const INVISIBLE = new RegExp(cls([[0x00, 0x08], [0x0e, 0x1f], [0x7f, 0x84], [0x86, 0x9f], 0x061c, 0x200b, 0x200e, 0x200f, [0x202a, 0x202e],
  [0x2060, 0x2064], [0x2066, 0x206f], 0xfeff, [0xfff9, 0xfffb]]), 'gu');
const clean = s => s.replace(INVISIBLE, '').replace(BREAKS, ' ').trim();
// A character was removed (not only a line break made a space): worth a warning.
const lostCharacters = s => s.replace(INVISIBLE, '') !== s;

let applied = 0;
const report = [];
for (const c of Array.isArray(changes) ? changes : []) {
  const became = { id: c?.id, layer: c?.layer, done: [] };
  report.push(became);
  if (!c || typeof c !== 'object' || !c.id || !c.layer) { became.why = 'no id or no layer'; continue; }
  const skip = why => { became.done = []; became.why = why; console.log(`- ${label}: ${why}, skipped`); };
  const label = `${c.layer}/${c.id} ${c.name}`;
  if (typeof c.id !== 'string' || typeof c.layer !== 'string') { skip('id and layer must be text'); continue; }
  if (LAYER_KEYS && !LAYER_KEYS.has(c.layer)) { skip('not a layer of the map'); continue; }
  if (badKey(c.layer) || badKey(c.id) || (c.src !== undefined && c.src !== '' && badKey(c.src))) { skip('the id or src is not a usable key'); continue; }
  // The record is the one the id names (F42); the key is its src only when that src is its own alone (F-7, F67).
  const built = builtKeys(c.layer);
  const rec = built ? built.ids.get(c.id) : undefined;
  const k = keyFor(c, built, CURATED.has(c.layer));
  if (k.refuse) { skip(k.refuse); continue; }
  const key = k.key;
  // An earlier correction of the same record under its other key is merged in, the older first, and its entry
  // removed, so that neither hides the other at the build (F68).
  const others = [...new Set([c.id, typeof c.src === 'string' ? c.src : '', rec && rec.src].filter(x => x && x !== key && !badKey(x)))]
    .filter(x => hasOwn(overrides, c.layer) && hasOwn(overrides[c.layer], x));
  const own = hasOwn(overrides, c.layer) && hasOwn(overrides[c.layer], key) ? overrides[c.layer][key] : undefined;
  const old = others.length || own ? Object.assign({}, ...others.map(x => overrides[c.layer][x]), own || {}) : undefined;
  const fix = { ...(old || {}) };
  const said = [];
  const warn = [];
  let changed = false;
  let stripped = false;
  let moveIsNoop = false;

  if (c.to !== undefined && !inArea(c.to)) { skip("outside the map's area"); continue; }
  if (c.to) {
    // The position the place has now is the built record's; the file's own from is only what the reporter's phone
    // held, so it is used only when the built record is not there to check against.
    // Without the built record the distance can only come from the file's own from, which the reporter chose: the
    // move is skipped unless --unchecked-moves is given (F232).
    if (!(rec && rec.ll) && !uncheckedMoves) { became.why = `moved, but ${built ? 'the place is not in' : 'its layer is not in'} ${LAYERS_DIR}, so the distance cannot be checked`; console.log(`- ${label}: ${became.why}; skipped (--unchecked-moves applies it)`); continue; }
    const ref = rec && rec.ll ? rec.ll : c.from;
    const from = isPos(fix.from) ? fix.from : ref; // F-3: keep the first from
    const m = isPos(ref) ? metres(ref, c.to) : null;
    const far = isPos(from) ? Math.max(metres(from, c.to), m ?? 0) : m;
    const limit = maxMove !== null ? maxMove : (rec && rec.ll ? HARD_MOVE : null);
    if (limit !== null && far !== null && far > limit) { skip(`moved ${far} m, over ${maxMove !== null ? '--max-move ' + maxMove : 'the ' + HARD_MOVE + ' m limit from the built position'}`); continue; }
    if (isPos(fix.from) && metres(fix.from, c.to) <= MOVED_BACK) {
      delete fix.ll; delete fix.approx; delete fix.from;
      said.push('moved back to its first position');
    } else if (isPos(from) && metres(from, c.to) <= MOVED_BACK) {
      // SL-05: the place is already where the file puts it (a move back applied a second time, or two moves that
      // cancel out in one file). Writing ll would only mark an approximate position exact and leave an override.
      said.push('already there');
      moveIsNoop = true;
    } else {
      fix.ll = c.to; fix.approx = false;
      if (isPos(from)) fix.from = from;
      said.push(m === null ? 'moved (distance unknown)' : rec && rec.ll ? `moved ${m} m` : `moved ${m} m by the file's own "from", not checked`);
      if (far !== null && far > LARGE_MOVE) warn.push(`!! large move: ${c.layer}/${c.id} moved ${far} m`);
      if (isPos(c.from) && rec && rec.ll && metres(c.from, rec.ll) > LARGE_MOVE) warn.push(`!! the file's from is ${metres(c.from, rec.ll)} m from the built position of ${c.layer}/${c.id}: the file does not describe this place`);
    }
    if (!moveIsNoop) changed = true;
    became.done.push('to');
  }
  if (c.gone) { fix.access = 'gone'; said.push(`gone (reported ${c.gone})`); changed = true; became.done.push('gone'); }
  else if (c.gone === false && fix.access === 'gone') { delete fix.access; said.push('no longer gone'); changed = true; } // F-2
  if (c.access !== undefined) {
    if (ACCESS.has(c.access)) { fix.access = c.access; said.push(`access ${c.access}`); changed = true; became.done.push('access'); }
    else warn.push(`!! ignored: ${c.layer}/${c.id} access`);
  }
  if (c.set && typeof c.set === 'object') {
    for (const [k, max] of Object.entries(SET_FIELDS)) {
      if (!(k in c.set)) continue;
      // A new name for a place whose id is its built name's slug would give it a new id at the build (design 8.4):
      // left out, decided by the built record's name, not by the name in the file (security review F269).
      if (k === 'name' && rec && rec.name && slug(rec.name) === c.id) { became.why = 'its new name would change its id'; console.log(`!! left out: ${c.layer}/${c.id} set.name, which would change its id`); continue; }
      const v = typeof c.set[k] === 'string' ? clean(c.set[k]) : c.set[k];
      if (typeof v === 'string' && lostCharacters(c.set[k])) stripped = true;
      if (typeof v === 'string' && v.length > 0 && v.length <= max) { fix[k] = v; said.push(`set ${k}`); changed = true; became.done.push(`set.${k}`); }
      else { became.why = `its new ${k} is not usable`; warn.push(`!! ignored: ${c.layer}/${c.id} set.${k}`); }
    }
  }
  if (c.hide !== undefined) {
    if (c.hide === true) { fix.hide = true; said.push('hidden'); changed = true; }
    else warn.push(`!! ignored: ${c.layer}/${c.id} hide`);
  }
  if (c.notes?.length) {
    if (notes) {
      // F-1: append to what is there; a note already there is not added again.
      const have = fix.addNote || '';
      const fresh = c.notes.map(n => {
        const text = clean(String(n.text));
        if (lostCharacters(String(n.text))) stripped = true;
        return `Reported ${inWords(n.d)}: ${text}`;
      }).filter(s => !have.includes(s));
      const already = c.notes.length - fresh.length;
      if (fresh.length) { fix.addNote = [have, ...fresh].filter(Boolean).join(' '); said.push(`${fresh.length} note(s) published`); changed = true; }
      if (already) said.push(`${already} note(s) already there`);
      became.done.push('note');
    } else said.push(`${c.notes.length} note(s) kept private`);
  }
  if (stripped) warn.push(`!! removed control or invisible characters from ${c.layer}/${c.id}`);
  if (changed && built && !rec) warn.push(`!! not in built data: ${c.layer}/${c.id}`);
  if (built && !rec) { became.done = []; became.why = 'the map has no place with its id'; }
  if (changed && rec && rec.name && typeof c.name === 'string' && c.name && c.name !== rec.name) warn.push(`!! name differs from the built record of ${c.layer}/${c.id}: "${c.name}" and "${rec.name}"`);
  for (const w of warn) console.log(w);
  if (!changed) { console.log(`- ${label}: ${said.join(', ') || 'nothing to apply'}`); continue; }
  fix.date = opts['--today'] === undefined && typeof c.decided === 'string' && DAY.test(c.decided) ? c.decided : day;
  if (!hasOwn(overrides, c.layer) || overrides[c.layer] === null || typeof overrides[c.layer] !== 'object') overrides[c.layer] = {};
  for (const x of others) delete overrides[c.layer][x];
  overrides[c.layer][key] = fix;
  applied++;
  const under = [key !== c.id ? `written under "${key}"` : '', others.length ? `merged with the earlier correction under ${others.map(x => `"${x}"`).join(', ')}` : ''].filter(Boolean);
  console.log(`+ ${label}: ${said.join(', ')}${under.length ? ` (${under.join('; ')})` : ''}`);
}
// Places added through the app (new-places.md 5.2): written to their own file keyed by their permanent id, which the
// build adds to their layer as one more source. Each is checked as the build would read it; a bad one is skipped.
const APP_ID = /^ir-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hasAppPart = Array.isArray(appAdded) || Array.isArray(appRemoved);
let appChanged = 0;
let appPlaces = null;
if (hasAppPart) {
  try { appPlaces = JSON.parse(fs.readFileSync(APP_PLACES, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (appPlaces === null || typeof appPlaces !== 'object' || Array.isArray(appPlaces)) appPlaces = {};
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const p of Array.isArray(appAdded) ? appAdded : []) {
    const id = p && typeof p.id === 'string' ? p.id : String(p?.id);
    const why = !APP_ID.test(id) ? 'not an id of a place added through the app'
      : typeof p.layer !== 'string' || badKey(p.layer) || (LAYER_KEYS && !LAYER_KEYS.has(p.layer)) ? 'not a layer of the map'
      : !inArea(p.ll) ? "outside the map's area"
      : typeof p.name !== 'string' || !clean(p.name) || clean(p.name).length > 400 ? 'no usable name' : '';
    if (why) { console.log(`- app place ${id}: ${why}, skipped`); continue; }
    const entry = { layer: p.layer, name: clean(p.name), ll: p.ll };
    if (typeof p.about === 'string' && clean(p.about)) {
      if (clean(p.about).length <= SET_FIELDS.about) entry.about = clean(p.about);
      else console.log(`!! ignored: app place ${id} about`);
    }
    entry.added = typeof p.added === 'string' && DAY.test(p.added) ? p.added : day;
    const label = `app place ${id} ${entry.name}`;
    if (hasOwn(appPlaces, id) && same(appPlaces[id], entry)) { console.log(`- ${label}: already there`); continue; }
    console.log(`+ ${label}: ${hasOwn(appPlaces, id) ? 'updated' : 'added'}`);
    appPlaces[id] = entry;
    appChanged++;
  }
  for (const p of Array.isArray(appRemoved) ? appRemoved : []) {
    const id = p && typeof p.id === 'string' ? p.id : String(p?.id);
    if (!APP_ID.test(id) || !hasOwn(appPlaces, id)) { console.log(`- app place ${id}: not there`); continue; }
    delete appPlaces[id];
    appChanged++;
    console.log(`- app place ${id}: removed`);
  }
}
if (opts['--report']) fs.writeFileSync(opts['--report'], JSON.stringify(report, null, 1) + '\n');
if (write) {
  fs.writeFileSync(OVERRIDES, JSON.stringify(overrides, null, 1) + '\n');
  if (hasAppPart) {
    const sorted = Object.fromEntries(Object.keys(appPlaces).sort().map(k => [k, appPlaces[k]]));
    fs.writeFileSync(APP_PLACES, JSON.stringify(sorted, null, 1) + '\n');
  }
  console.log(`\nWrote ${applied} correction(s) to ${OVERRIDES}. Now run: node scripts/build-layers.mjs`);
  if (hasAppPart) console.log(`Wrote ${appChanged} change(s) of places added through the app to ${APP_PLACES}.`);
} else {
  console.log(`\n${applied} correction(s) would be applied. Check them, then run again with --write.`);
  if (hasAppPart) console.log(`${appChanged} change(s) of places added through the app would be written to ${APP_PLACES}.`);
}
