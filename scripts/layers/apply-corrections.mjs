// Merge a "Share changes" file from the app into scripts/layers/overrides.json, which corrects the map for
// everyone at the next build. This is the approval step: read the summary it prints, and only then write.
//
// Usage: node scripts/layers/apply-corrections.mjs corrections-2026-12-01.json [--write] [--publish-notes]
//   Without --write it only prints what it would change.
//   Moved pins and places marked gone are applied. Notes stay private unless --publish-notes is given, in
//   which case each note is added to the place's note line with its date.
// Then rebuild: node scripts/build-layers.mjs
import fs from 'fs';

const file = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!file) { console.log('Usage: node scripts/layers/apply-corrections.mjs FILE.json [--write] [--publish-notes]'); process.exit(1); }
const write = process.argv.includes('--write');
const notes = process.argv.includes('--publish-notes');
const OVERRIDES = 'scripts/layers/overrides.json';
const overrides = JSON.parse(fs.readFileSync(OVERRIDES, 'utf8'));
const { changes = [], exported } = JSON.parse(fs.readFileSync(file, 'utf8'));
const day = (exported || new Date().toISOString()).slice(0, 10);

const metres = (a, b) => {
  const R = 6371000, r = x => x * Math.PI / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};

let applied = 0;
for (const c of changes) {
  if (!c.id || !c.layer) continue;
  const fix = { ...(overrides[c.layer]?.[c.id] || {}) };
  const said = [];
  if (c.to) { fix.ll = c.to; fix.approx = false; fix.from = c.from; said.push(`moved ${metres(c.from, c.to)} m`); }
  if (c.gone) { fix.access = 'gone'; said.push(`gone (reported ${c.gone})`); }
  if (c.notes?.length) {
    if (notes) { fix.addNote = c.notes.map(n => `Reported ${n.d}: ${n.text}`).join(' '); said.push(`${c.notes.length} note(s) published`); }
    else said.push(`${c.notes.length} note(s) kept private`);
  }
  if (!c.to && !c.gone && !(notes && c.notes?.length)) { console.log(`- ${c.layer}/${c.id} ${c.name}: ${said.join(', ') || 'nothing to apply'}`); continue; }
  fix.date = day;
  (overrides[c.layer] ||= {})[c.id] = fix;
  applied++;
  console.log(`+ ${c.layer}/${c.id} ${c.name}: ${said.join(', ')}`);
}
if (write) {
  fs.writeFileSync(OVERRIDES, JSON.stringify(overrides, null, 1) + '\n');
  console.log(`\nWrote ${applied} correction(s) to ${OVERRIDES}. Now run: node scripts/build-layers.mjs`);
} else {
  console.log(`\n${applied} correction(s) would be applied. Check them, then run again with --write.`);
}
