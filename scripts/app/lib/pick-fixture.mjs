#!/usr/bin/env node
// One-off generator for fixture v1 (data.md section 5). It reads the real data/ and writes a mini repository to
// core/fixtures/places/v1: every layer in the real order, 4 tier-1 and 4 tier-2 places per layer (fewer where a layer
// has fewer) chosen by the SHA-1 of the id, plus a place or more for every anomaly group of the design and every
// place in named-places.json. It is not run in CI: the committed output is the fixture. The choice is
// deterministic: the same data gives the same files. Layer counts and photo totals are recomputed for what was kept.
//
//   node scripts/app/lib/pick-fixture.mjs [--repo DIR] [--out DIR]
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { cellOf } from '../../../core/src/geo/cell.ts'
import { canonicalJson } from './build.mjs'
import { writeFixtureRepo } from './fixture-io.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const args = parseArgs({ options: { repo: { type: 'string' }, out: { type: 'string' } } }).values
const repo = path.resolve(args.repo ?? ROOT)
const out = path.resolve(args.out ?? path.join(ROOT, 'core/fixtures/places/v1'))

/** Layer fields the app database keeps; the build-only fields (fetch, dedupe, claims, accessMap) are left out. */
const LAYER_FIELDS = ['key', 'name', 'icon', 'color', 'ink', 'description', 'source', 'licence', 'curated', 'defaultOn', 'attribution', 'family',
  'compact', 'defaultAccess', 'urls', 'kinds', 'fetched']

const NAMED = [
  { role: 'angelOfTheNorth', layer: 'gormley', id: 'angel-of-the-north' },
  { role: 'anotherPlace', layer: 'gormley', id: 'another-place' },
  { role: 'kelpies', layer: 'landart', id: 'kelpies' },
  { role: 'avebury', layer: 'prehistoric', id: 'wd-q661855' },
  { role: 'rollrightStones', layer: 'prehistoric', id: 'wd-q7361310' },
  { role: 'cerneAbbasGiant', layer: 'follies', id: 'wd-q1055469' },
  { role: 'uffingtonWhiteHorse', layer: 'follies', id: 'wd-q1056493' },
  { role: 'wookeyHoleCaves', layer: 'caves', id: 'wd-q4274972' },
]

const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'data/layers.json'), 'utf8'))
const recs = []
for (const L of manifest) {
  for (const f of L.files) for (const r of JSON.parse(fs.readFileSync(path.join(repo, f.file), 'utf8'))) recs.push({ key: L.key, tier: f.tier, r })
}
const idOf = (r) => r.id ?? r.name
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex')
const photos = (r) => r.photos ?? []

const picked = new Map() // `${layer}\n${id}` -> { key, tier, r }
const roles = {}
function take(x, role) {
  const k = `${x.key}\n${idOf(x.r)}`
  if (!picked.has(k)) picked.set(k, x)
  if (role) {
    if (roles[role]) throw new Error(`role ${role} used twice`)
    roles[role] = { layer: x.key, id: x.r.id ?? null, name: x.r.name }
  }
}

/** Takes the first `n` records (in layer then file order) that satisfy `pred`; roles are `role`, or `role1`, `role2`... */
function first(role, pred, n = 1, why = role) {
  let c = 0
  for (const x of recs) {
    if (!pred(x.key, x.tier, x.r)) continue
    c++
    take(x, n === 1 ? role : `${role}${c}`)
    if (c >= n) break
  }
  if (c < n) throw new Error(`rule "${why}": wanted ${n}, found ${c}`)
}

// 1. every layer: 4 tier-1 and 4 tier-2 places, spread by the hash of the id
for (const L of manifest) {
  for (const tier of [1, 2]) {
    const cands = recs.filter((x) => x.key === L.key && x.tier === tier).sort((a, b) => (sha1(idOf(a.r)) < sha1(idOf(b.r)) ? -1 : 1))
    for (const x of cands.slice(0, 4)) take(x)
  }
}
// 2. named places
for (const n of NAMED) {
  const x = recs.find((y) => y.key === n.layer && y.r.id === n.id)
  if (!x) throw new Error(`named place ${n.id} not found`)
  take(x, n.role)
}
// 3. ids
first('noId', (k, t, r) => !r.id)
first('prefixedId', (k, t, r) => (r.id ?? '').startsWith(`${k}-`), 4)
first('charmTrail', (k, t, r) => r.wikidata === 'Q6189579', 5)
first('artworkTwin', (k, t, r) => r.id === 'artwork-wd-q2297133')
first('artworkTwinOriginal', (k, t, r) => r.id === 'wd-q2297133')
first('ghostsignsSons', (k, t, r) => r.id === 'ghostsigns-lgs-sons')
first('ghostsignsSons2', (k, t, r) => r.id === 'ghostsigns-lgs-sons-2')
first('longId', (k, t, r) => (r.id ?? '').length >= 75)
first('slugWithDigits', (k, t, r) => k === 'goldsworthy' && /-\d+$/.test(r.id), 2)
// 4. names
first('untrimmedName', (k, t, r) => r.name !== r.name.trim(), 3)
first('longestName', (k, t, r) => r.name.length >= 300)
first('greekName', (k, t, r) => r.name === 'Πάντα ῥεῖ')
first('gaelicName', (k, t, r) => k === 'listed' && /[àèìòùÀ]/.test(r.name), 2)
first('welshName', (k, t, r) => /[ŵŷâêîôû]/.test(r.name), 2)
first('curlyApostropheName', (k, t, r) => r.name.includes('’'), 2)
first('symbolName', (k, t, r) => !/[\p{L}\p{N}]/u.test(r.name.trim()), 1)
// 5. links
first('bareDomainUrl', (k, t, r) => r.url && !r.url.startsWith('http') && r.url.includes('.'), 3)
first('junkUrl', (k, t, r) => r.url === 'website' || r.url === 'Q113370209', 2)
first('httpUrl', (k, t, r) => (r.url ?? '').startsWith('http:'), 2)
first('longestUrl', (k, t, r) => (r.url ?? '').length >= 185)
// 6. dates
first('seenYearOnly', (k, t, r) => r.seen && r.seen.length === 4, 2)
first('seenYearMonth', (k, t, r) => r.seen && r.seen.length === 7, 2)
first('seenBefore1900', (k, t, r) => r.seen && r.seen < '1900', 2)
first('seenByNode', (k, t, r) => (r.seenBy ?? '').startsWith('osm node'), 2)
first('seenByWay', (k, t, r) => (r.seenBy ?? '').startsWith('osm way'))
first('seenByRelation', (k, t, r) => (r.seenBy ?? '').startsWith('osm relation'))
// 7. photos
first('photosFour', (k, t, r) => photos(r).length === 4, 2)
first('photoNoDate', (k, t, r) => photos(r).some((p) => !('date' in p)), 2)
first('photoYearOnly', (k, t, r) => photos(r).some((p) => (p.date ?? '').length === 4), 2)
first('photoRelative', (k, t, r) => photos(r).some((p) => !p.src.startsWith('http')), 3)
first('photoLicenceJurisdiction', (k, t, r) => photos(r).some((p) => / [a-z]{2}$/.test(p.license)), 6)
first('photoLicenceCc0', (k, t, r) => photos(r).some((p) => p.license === 'CC0'))
first('photoLicencePublicDomain', (k, t, r) => photos(r).some((p) => p.license === 'Public domain'))
first('photoLicenceCcBy25', (k, t, r) => photos(r).some((p) => p.license === 'CC BY 2.5'))
first('photoArtist80', (k, t, r) => photos(r).some((p) => p.artist.length >= 80))
first('photoSrcLongest', (k, t, r) => photos(r).some((p) => p.src.length > 700))
first('photoArtistLineBreak', (k, t, r) => photos(r).some((p) => p.artist.includes('\n')))
first('photoSharedByThree', (k, t, r) => ['wd-q4339544', 'wd-q2397485', 'wd-q5137828'].includes(r.id), 3)
// 8. access and quality
for (const a of ['gone', 'limited', 'unknown']) first(`access_${a}`, (k, t, r) => r.access === a, 3)
first('goneInCurated', (k, t, r) => r.access === 'gone' && ['goldsworthy', 'writers'].includes(k), 2)
first('approxTrue', (k, t, r) => r.approx === true, 2)
first('approxFalse', (k, t, r) => r.approx === false, 2)
first('countOverOne', (k, t, r) => (r.count ?? 0) > 1, 2)
// 9. compact behaviour
first('gradeI', (k, t, r) => r.grade === 'I' && k === 'listed')
first('gradeIIStar', (k, t, r) => r.grade === 'II*' && k === 'listed')
first('gradeScottish', (k, t, r) => ['A', 'B'].includes(r.grade) && k === 'listed', 2)
first('milestoneGradeII', (k, t, r) => r.grade === 'II' && k === 'milestones')
first('warMemorialGrade', (k, t, r) => r.grade && k === 'warmemorials', 2)
first('gridRange', (k, t, r) => (r.grid ?? '').startsWith('Between'))
first('gridSixFigure', (k, t, r) => /^[A-Z]{2} \d{3} \d{3}$/.test(r.grid ?? ''))
first('yearListed', (k, t, r) => String(r.year ?? '').startsWith('Listed'))
first('yearWords', (k, t, r) => ['under construction', '2017 onwards', '1996–2003'].includes(r.year), 3)
first('yearOdd', (k, t, r) => /^(\d{2}\/\d{2}\/\d{4}|c\d{4}-\d{4}|~\d{4}.*|\d{4}s|March \d{4}|\d{2} August \d{4})$/.test(String(r.year ?? '')), 4)
first('aboutWithNewline', (k, t, r) => (r.about ?? '').includes('\n'), 2)
first('aboutLongest', (k, t, r) => (r.about ?? '').length >= 680)
first('srcLongest', (k, t, r) => (r.src ?? '').length > 1000)
first('srcManyGeograph', (k, t, r) => (r.src ?? '').split('geograph').length - 1 >= 6)
first('hasNote', (k, t, r) => Boolean(r.note), 2)
first('hasAuthor', (k, t, r) => Boolean(r.author), 2)
first('greenmanNoRegion', (k, t, r) => k === 'greenman' && !('region' in r), 2)
first('regionIreland', (k, t, r) => r.region === 'Ireland', 2)
first('regionNorthernIreland', (k, t, r) => r.region === 'Northern Ireland')
first('museumOwnAccess', (k, t, r) => k === 'museums' && 'access' in r, 2)
first('listedNoAccess', (k, t, r) => k === 'listed' && !('access' in r))
first('listedNoKind', (k, t, r) => k === 'listed' && !('kind' in r))
first('plaqueNoPhotosKey', (k, t, r) => k === 'plaques' && !('photos' in r))
first('curatedEmptyPhotos', (k, t, r) => ['goldsworthy', 'gormley', 'landart', 'writers', 'greenman'].includes(k) && Array.isArray(r.photos) && r.photos.length === 0, 2)
// 10. geography
first('lonNearZero', (k, t, r) => Math.abs(r.ll[1]) < 0.0001, 2)
first('lonEast', (k, t, r) => r.ll[1] > 1.7, 2)
first('shortCoordinates', (k, t, r) => (String(r.ll[0]).split('.')[1] ?? '').length <= 2, 2)
take(recs.reduce((a, b) => (b.r.ll[0] > a.r.ll[0] ? b : a)), 'northernmost')
take(recs.reduce((a, b) => (b.r.ll[0] < a.r.ll[0] ? b : a)), 'southernmost')
take(recs.reduce((a, b) => (b.r.ll[1] < a.r.ll[1] ? b : a)), 'westernmost')
take(recs.reduce((a, b) => (b.r.ll[1] > a.r.ll[1] ? b : a)), 'easternmost')
const cellCounts = new Map()
for (const x of recs) {
  const c = cellOf(Math.round(x.r.ll[0] * 1e5), Math.round(x.r.ll[1] * 1e5))
  cellCounts.set(c, (cellCounts.get(c) ?? 0) + 1)
}
const densest = [...cellCounts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0] // the busiest grid cell, in central London
first('londonCell', (k, t, r) => cellOf(Math.round(r.ll[0] * 1e5), Math.round(r.ll[1] * 1e5)) === densest, 12)
first('samePoint', (k, t, r) => r.ll[0] === 51.51001 && r.ll[1] === -0.22583, 6)
// 11. duplicates
first('duplicateListed', (k, t, r) => ['hes-lb7430', 'hes-lb27793'].includes(r.id), 2)
first('duplicateArtwork', (k, t, r) => ['osm-n12986552648', 'osm-n12986635924'].includes(r.id), 2)
first('artworkAlsoWriters', (k, t, r) => ['wd-q18159614', 'wilde-a-conversation-with-oscar-wilde'].includes(r.id), 2)
first('artworkAlsoListed', (k, t, r) => ['wd-q17770643', 'hes-lb20057'].includes(r.id), 2)
first('tier1PlainArtwork', (k, t, r) => t === 1 && k === 'artwork' && photos(r).length === 0 && !r.wikidata, 2)
// 12. roles for the v2 scenarios (data.md 5): places with no same-name place within 150 m, so a removal has no twin
const near = (a, b) => Math.abs(a.r.ll[0] - b.r.ll[0]) < 0.003 && Math.abs(a.r.ll[1] - b.r.ll[1]) < 0.005
const isolated = (x) => !recs.some((y) => y !== x && y.r.name.toLowerCase() === x.r.name.toLowerCase() && near(x, y))
const pickIsolated = (key, tier, role, skip = 0) => {
  const cands = recs.filter((x) => x.key === key && x.tier === tier && x.r.id && isolated(x)).sort((a, b) => (sha1(a.r.id) < sha1(b.r.id) ? -1 : 1))
  take(cands[skip], role)
}
pickIsolated('rocks', 2, 'removedAlone')
pickIsolated('rocks', 2, 'removedTwoCandidates', 1)
pickIsolated('caves', 2, 'moved20')
pickIsolated('caves', 2, 'moved200', 1)
pickIsolated('wells', 2, 'renamed')
pickIsolated('trees', 2, 'layerMoved')

// ---- write ----
const layers = manifest.map((L) => {
  const entry = {}
  for (const f of LAYER_FIELDS) if (L[f] !== undefined) entry[f] = L[f]
  entry.files = []
  return entry
})
const records = new Map()
for (const x of recs) {
  if (!picked.has(`${x.key}\n${idOf(x.r)}`)) continue
  const k = `${x.key}-${x.tier}`
  if (!records.has(k)) records.set(k, [])
  records.get(k).push(x.r)
}
writeFixtureRepo(out, { layers, records })
// roles: the id the build makes up for the record with none (data.md 1.5) is written the same way here
for (const x of recs) {
  if (x.r.id) continue
  for (const role of Object.values(roles)) {
    if (role.id === null && role.layer === x.key && role.name === x.r.name) {
      role.id = `h-${x.key}-${sha1(`${x.key}|${x.r.name.trim()}|${String(x.r.ll[0])},${String(x.r.ll[1])}`).slice(0, 8)}`
    }
  }
}
fs.writeFileSync(path.join(out, 'roles.json'), canonicalJson(roles))
fs.writeFileSync(
  path.join(path.dirname(out), 'named-places.json'),
  canonicalJson({
    description: 'Real places the tests and the screens refer to by name; every one is in fixtures v1 and v2.',
    fixture: 'places/named-places',
    places: NAMED.map(({ role, layer, id }) => ({ role, layer, id, name: roles[role].name })),
    provenance: 'chosen by hand from data/layers by name',
    schema: 1,
  }),
)
console.log(`picked ${picked.size} places, ${Object.keys(roles).length} roles, into ${out}`)
