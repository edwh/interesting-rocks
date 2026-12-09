// Merge a corrections file into scripts/layers/overrides.json, which corrects the map for everyone at the next
// build. The file comes from the website's "Share changes" button or from the app's server
// (rocks-server export-corrections). This is the approval step: read the summary it prints, and only then write.
//
// Usage: node scripts/layers/apply-corrections.mjs corrections-2026-12-01.json [--write] [--publish-notes]
//          [--overrides PATH] [--layers-dir DIR] [--max-move METRES] [--today YYYY-MM-DD]
//   Without --write it only prints what it would change.
//   Moved pins and places marked gone are applied; so are access, a few corrected fields (set) and hide. Notes stay
//   private unless --publish-notes is given, in which case each note is added to the place's note line with its
//   date (a note already there is not added again, so the same file can be applied twice).
//   --overrides  the overrides file to update (default scripts/layers/overrides.json)
//   --layers-dir the built layers, to warn about a place that is not in them (default data/layers)
//   --max-move   skip a change that moves a place further than this many metres (default: warn over 500 m)
//   --today      the date written on each correction (default the file's export day)
// Then rebuild: node scripts/build-layers.mjs
import fs from 'fs';
import path from 'path';

const VALUE_FLAGS = new Set(['--overrides', '--layers-dir', '--max-move', '--today']);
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
const notes = !!opts['--publish-notes'];
const OVERRIDES = opts['--overrides'] || 'scripts/layers/overrides.json';
const LAYERS_DIR = opts['--layers-dir'] || 'data/layers';
const maxMove = opts['--max-move'] !== undefined ? Number(opts['--max-move']) : null;
if (maxMove !== null && !(maxMove > 0)) { console.log('--max-move needs a number of metres'); process.exit(1); }
if (opts['--today'] !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(opts['--today'])) { console.log('--today needs YYYY-MM-DD'); process.exit(1); }
const overrides = JSON.parse(fs.readFileSync(OVERRIDES, 'utf8'));
const { changes = [], exported } = JSON.parse(fs.readFileSync(file, 'utf8'));
const day = opts['--today'] || (exported || new Date().toISOString()).slice(0, 10);

const metres = (a, b) => {
  const R = 6371000, r = x => x * Math.PI / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};
// The map's area (the build drops a place outside it).
const inArea = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= 49.8 && p[0] <= 61 && p[1] >= -10.7 && p[1] <= 2;
const isPos = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const LARGE_MOVE = 500;
const MOVED_BACK = 3;
const ACCESS = new Set(['open', 'limited', 'gone']);
const SET_FIELDS = { name: 400, kind: 400, year: 400, artist: 400, about: 1000 };

// The ids (and source ids) of each layer's built records, read only when the folder holds the layer's files.
const builtCache = {};
function builtKeys(layer) {
  if (layer in builtCache) return builtCache[layer];
  let names = [];
  try { names = fs.readdirSync(LAYERS_DIR).filter(n => n.startsWith(layer + '-') && /^\d+\.json$/.test(n.slice(layer.length + 1))); } catch { /* no folder */ }
  if (!names.length) return (builtCache[layer] = null);
  const keys = new Set();
  for (const n of names) {
    let recs = [];
    try { recs = JSON.parse(fs.readFileSync(path.join(LAYERS_DIR, n), 'utf8')); } catch { /* unreadable: no keys */ }
    for (const r of Array.isArray(recs) ? recs : []) {
      if (r && r.id) keys.add(String(r.id));
      if (r && r.src) keys.add(String(r.src));
    }
  }
  return (builtCache[layer] = keys);
}

let applied = 0;
for (const c of changes) {
  if (!c.id || !c.layer) continue;
  const label = `${c.layer}/${c.id} ${c.name}`;
  // F-7: the build looks a record up by its src first; an id can be renamed by a collision.
  const key = typeof c.src === 'string' && c.src ? c.src : c.id;
  const old = overrides[c.layer]?.[key];
  const fix = { ...(old || {}) };
  const said = [];
  const warn = [];
  let changed = false;

  if (c.to !== undefined && !inArea(c.to)) { console.log(`- ${label}: outside the map's area, skipped`); continue; }
  if (c.to) {
    const from = isPos(fix.from) ? fix.from : c.from; // F-3: keep the first from
    const m = isPos(c.from) ? metres(c.from, c.to) : null;
    const far = isPos(from) ? metres(from, c.to) : m;
    if (maxMove !== null && far !== null && far > maxMove) { console.log(`- ${label}: moved ${far} m, over --max-move ${maxMove}, skipped`); continue; }
    if (isPos(fix.from) && metres(fix.from, c.to) <= MOVED_BACK) {
      delete fix.ll; delete fix.approx; delete fix.from;
      said.push('moved back to its first position');
    } else {
      fix.ll = c.to; fix.approx = false;
      if (isPos(from)) fix.from = from;
      said.push(m === null ? 'moved (distance unknown)' : `moved ${m} m`);
      if (far !== null && far > LARGE_MOVE) warn.push(`!! large move: ${c.layer}/${c.id} moved ${far} m`);
    }
    changed = true;
  }
  if (c.gone) { fix.access = 'gone'; said.push(`gone (reported ${c.gone})`); changed = true; }
  else if (c.gone === false && fix.access === 'gone') { delete fix.access; said.push('no longer gone'); changed = true; } // F-2
  if (c.access !== undefined) {
    if (ACCESS.has(c.access)) { fix.access = c.access; said.push(`access ${c.access}`); changed = true; }
    else warn.push(`!! ignored: ${c.layer}/${c.id} access`);
  }
  if (c.set && typeof c.set === 'object') {
    for (const [k, max] of Object.entries(SET_FIELDS)) {
      if (!(k in c.set)) continue;
      const v = c.set[k];
      if (typeof v === 'string' && v.length > 0 && v.length <= max) { fix[k] = v; said.push(`set ${k}`); changed = true; }
      else warn.push(`!! ignored: ${c.layer}/${c.id} set.${k}`);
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
      const fresh = c.notes.map(n => `Reported ${n.d}: ${n.text}`).filter(s => !have.includes(s));
      const already = c.notes.length - fresh.length;
      if (fresh.length) { fix.addNote = [have, ...fresh].filter(Boolean).join(' '); said.push(`${fresh.length} note(s) published`); changed = true; }
      if (already) said.push(`${already} note(s) already there`);
    } else said.push(`${c.notes.length} note(s) kept private`);
  }
  const built = builtKeys(c.layer);
  if (changed && built && !built.has(String(c.id)) && !(c.src && built.has(String(c.src)))) warn.push(`!! not in built data: ${c.layer}/${c.id}`);
  for (const w of warn) console.log(w);
  if (!changed) { console.log(`- ${label}: ${said.join(', ') || 'nothing to apply'}`); continue; }
  fix.date = day;
  (overrides[c.layer] ||= {})[key] = fix;
  applied++;
  console.log(`+ ${label}: ${said.join(', ')}`);
}
if (write) {
  fs.writeFileSync(OVERRIDES, JSON.stringify(overrides, null, 1) + '\n');
  console.log(`\nWrote ${applied} correction(s) to ${OVERRIDES}. Now run: node scripts/build-layers.mjs`);
} else {
  console.log(`\n${applied} correction(s) would be applied. Check them, then run again with --write.`);
}
