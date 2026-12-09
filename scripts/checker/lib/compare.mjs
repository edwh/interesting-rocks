// The comparison of two sets of place records (one source's records, or one layer's built places), in plain code.
// Kinds of change: added, removed, changed (with aspects: moved, renamed, kind, text, links, photos-added,
// photos-removed, photos-recredited, access, licence, id-changed, sources, seen), and pairs that are really one
// place: reidentified (the same place under a new source record), merged and split. Changes that mean nothing
// (spacing, letter case, a shift of a metre or two, a re-ordered list) are counted in `quiet` and kept out of the
// lists. Everything is sorted, so the same input always gives the same output.
import { fold } from '../../../core/src/text/fold.ts'
import { metres } from './util.mjs'

// Mirrors stableId() in scripts/build-layers.mjs: the reference a bulk layer's id is made from.
import crypto from 'node:crypto'
const hash8 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 8)
export function primaryRef(r) {
  const src = String(r.src || '')
  let m
  if ((m = /openplaques (\d+)/.exec(src))) return 'op-' + m[1]
  if ((m = /wikidata (Q\d+)/.exec(src)) || (r.wikidata && (m = [0, r.wikidata]))) return 'wd-' + m[1].toLowerCase()
  if ((m = /nhle (\d+)/.exec(src))) return 'nhle-' + m[1]
  if ((m = /hes (LB\d+)/i.exec(src))) return 'hes-' + m[1].toLowerCase()
  if ((m = /cadw (\d+)/.exec(src))) return 'cadw-' + m[1]
  if ((m = /osm (node|way|relation) (\d+)/.exec(src))) return `osm-${m[1][0]}${m[2]}`
  if ((m = /\bgcr (\d+)/.exec(src))) return 'gcr-' + m[1]
  if ((m = /\blpo ([^;]+)/.exec(src))) return 'lpo-' + m[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const geo = [...src.matchAll(/geograph (\d+)/g)].map((x) => +x[1]).sort((a, b) => a - b)
  const files = [...src.matchAll(/commons (File:[^+;]+?\.(?:jpe?g|png|tiff?|gif))/gi)].map((x) => x[1].trim()).sort()
  if (files.length) return 'cm-' + hash8(files[0])
  if (geo.length) return 'geo-' + geo[0]
  if ((m = /london-ghostsigns ([a-z0-9-]+)/.exec(src))) return 'lgs-' + m[1]
  return null
}

/** Every source reference a record carries, written as the ids the build would make of them. */
export function refsOf(r) {
  const src = String(r.src || '')
  const out = new Set()
  for (const m of src.matchAll(/wikidata (Q\d+)/g)) out.add('wd-' + m[1].toLowerCase())
  if (r.wikidata && /^Q\d+$/.test(r.wikidata)) out.add('wd-' + r.wikidata.toLowerCase())
  for (const m of src.matchAll(/osm (node|way|relation) (\d+)/g)) out.add(`osm-${m[1][0]}${m[2]}`)
  for (const m of src.matchAll(/openplaques (\d+)/g)) out.add('op-' + m[1])
  for (const m of src.matchAll(/nhle (\d+)/g)) out.add('nhle-' + m[1])
  for (const m of src.matchAll(/hes (LB\d+)/gi)) out.add('hes-' + m[1].toLowerCase())
  for (const m of src.matchAll(/cadw (\d+)/g)) out.add('cadw-' + m[1])
  for (const m of src.matchAll(/geograph (\d+)/g)) out.add('geo-' + m[1])
  // A built record of a compact layer has no src: its id is its reference.
  if (!src && r.id && /^(wd-q\d+|osm-[nwr]\d+|op-\d+|nhle-\d+|hes-lb\d+|cadw-\d+|geo-\d+)$/.test(r.id)) out.add(r.id)
  return [...out]
}

const absent = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
const loose = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase()
const IGNORE = new Set(['fetched', 'cat', '_from'])
const KIND = new Set(['kind', 'group', 'tier', 'grade'])
const LINKS = new Set(['url', 'wikidata'])
const LICENCE = new Set(['lic', 'license', 'licence'])
const SEEN = new Set(['seen', 'seenBy'])
const aspectOf = (k) => (k === 'name' ? 'renamed' : KIND.has(k) ? 'kind' : LINKS.has(k) ? 'links' : LICENCE.has(k) ? 'licence'
  : k === 'access' ? 'access' : k === 'id' ? 'id-changed' : k === 'src' ? 'sources' : SEEN.has(k) ? 'seen' : 'text')
const srcParts = (s) => String(s || '').split(/;|\s\+\s/).map((x) => x.trim()).filter(Boolean)

function diffPhotos(a = [], b = [], aspects, quiet) {
  const key = (p) => (p && (p.page || p.src)) || JSON.stringify(p)
  const A = new Map(a.map((p) => [key(p), p]))
  const B = new Map(b.map((p) => [key(p), p]))
  if ([...B.keys()].some((k) => !A.has(k))) aspects.add('photos-added')
  if ([...A.keys()].some((k) => !B.has(k))) aspects.add('photos-removed')
  for (const [k, p] of A) {
    const q = B.get(k)
    if (!q) continue
    const lic = (x) => String(x.license || '').trim()
    const art = (x) => String(x.artist || '').trim()
    if (lic(p) !== lic(q) || art(p) !== art(q)) {
      if (lic(p) === lic(q) && loose(art(p)) === loose(art(q))) quiet.add('spacing_or_case')
      else aspects.add('photos-recredited')
    } else if (JSON.stringify(p) !== JSON.stringify(q)) quiet.add('photo-detail')
  }
  const sameSet = A.size === B.size && [...A.keys()].every((k) => B.has(k))
  if (sameSet && [...A.keys()].join('\n') !== [...B.keys()].join('\n')) quiet.add('reordered')
}

/** The differences between two versions of one record: aspects that matter, quiet ones, and the changed values. */
export function diffRecord(before, after, { quietMoveM = 3 } = {}) {
  const aspects = new Set()
  const quiet = new Set()
  const b = {}
  const a = {}
  let distanceM
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !IGNORE.has(k)).sort()
  for (const k of keys) {
    const x = before[k]
    const y = after[k]
    if (absent(x) && absent(y)) continue
    if (k === 'll') {
      if (!Array.isArray(x) || !Array.isArray(y)) { aspects.add('moved'); b.ll = x; a.ll = y; continue }
      const d = metres(x, y)
      if (d >= quietMoveM) { aspects.add('moved'); distanceM = Math.round(d) } else if (d > 0) quiet.add('position-nudge')
      continue
    }
    if (k === 'photos') {
      const n = aspects.size
      diffPhotos(x, y, aspects, quiet)
      if (aspects.size !== n) { b.photos = x || []; a.photos = y || [] }
      continue
    }
    if (k === 'src') {
      const p = srcParts(x)
      const q = srcParts(y)
      if (p.join('\n') === q.join('\n')) continue
      if ([...p].sort().join('\n') === [...q].sort().join('\n')) quiet.add('reordered')
      else { aspects.add('sources'); b.src = x; a.src = y }
      continue
    }
    if (JSON.stringify(x) === JSON.stringify(y)) continue
    if (typeof x === 'string' && typeof y === 'string' && loose(x) === loose(y)) { quiet.add('spacing_or_case'); continue }
    if (Array.isArray(x) && Array.isArray(y) && JSON.stringify([...x].map(String).sort()) === JSON.stringify([...y].map(String).sort())) {
      quiet.add('reordered'); continue
    }
    aspects.add(aspectOf(k))
    b[k] = x
    a[k] = y
  }
  return { aspects: [...aspects].sort(), quiet: [...quiet].sort(), before: b, after: a, distanceM }
}

const SLIM = ['id', 'name', 'll', 'kind', 'group', 'grade', 'tier', 'artist', 'place', 'access', 'url', 'wikidata', 'src', 'lic', 'about']
/** The parts of a record a report shows. */
export function slim(r) {
  const o = {}
  for (const k of SLIM) if (!absent(r[k])) o[k] = k === 'about' ? String(r[k]).slice(0, 300) : r[k]
  if (Array.isArray(r.photos) && r.photos.length) o.photos = r.photos.length
  return o
}

/** The key a record is compared by: its id (hand-curated layers, built places) or its main source reference. */
export function keyOf(r, keyBy) {
  if (keyBy === 'id') return r.id || r.src || 'name:' + r.name
  return primaryRef(r) || r.id || r.src || 'name:' + r.name
}

function keyed(records, keyBy) {
  const groups = new Map()
  for (const r of records) {
    const k = keyOf(r, keyBy)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(r)
  }
  const out = new Map()
  for (const [k, list] of groups) {
    if (list.length === 1) { out.set(k, list[0]); continue }
    const order = (r) => [r.name, ...(r.ll || []), JSON.stringify(r)].join('\u0000')
    list.sort((p, q) => (order(p) < order(q) ? -1 : order(p) > order(q) ? 1 : 0))
    list.forEach((r, i) => out.set(i ? `${k}#${i + 1}` : k, r))
  }
  return out
}

const words = (n) => new Set(String(n).toLowerCase().match(/[a-z]{4,}/g) || [])
const shareWord = (a, b) => { const w = words(b); return [...words(a)].some((x) => w.has(x)) }
const near = (a, b) => (Array.isArray(a.ll) && Array.isArray(b.ll) ? metres(a.ll, b.ll) : Infinity)
const idOf = (r, keyBy) => (keyBy === 'id' ? r.id : primaryRef(r) || r.id)
function subtypeOf(before, after) {
  const p = primaryRef(before) || ''
  const q = primaryRef(after) || ''
  if (p.startsWith('osm-n') && /^osm-[wr]/.test(q)) return 'osm-node-to-way'
  if (p.startsWith('wd-') && q.startsWith('wd-')) return 'wikidata-changed'
  return 'source-changed'
}

/**
 * Compare two record lists. Options: keyBy 'ref' (default; a source's records) or 'id' (hand-curated layers and
 * built places), quietMoveM (a smaller move is quiet), pairRadiusM (how far apart two records may be and still be
 * one place re-identified).
 */
export function compareSets(beforeList, afterList, { keyBy = 'ref', quietMoveM = 3, pairRadiusM = 150 } = {}) {
  const B = keyed(beforeList, keyBy)
  const A = keyed(afterList, keyBy)
  const quiet = {}
  const changed = []
  let unchanged = 0
  const removed = []
  const added = []
  for (const [k, b] of B) {
    const a = A.get(k)
    if (!a) { removed.push({ key: k, rec: b }); continue }
    const d = diffRecord(b, a, { quietMoveM })
    for (const q of d.quiet) quiet[q] = (quiet[q] || 0) + 1
    if (!d.aspects.length) { unchanged++; continue }
    changed.push({ kind: 'changed', key: k, aspects: d.aspects, distanceM: d.distanceM,
      before: { id: b.id, name: b.name, ll: b.ll, ...d.before }, after: { id: a.id, name: a.name, ll: a.ll, ...d.after }, rec: a, recBefore: b })
  }
  for (const [k, a] of A) if (!B.has(k)) added.push({ key: k, rec: a })

  // Pairs. First a removal and an addition that are one place: a shared reference, or the same name close by, or
  // very close with a word in common. The nearest pairs are taken first.
  const pairs = []
  const cands = []
  for (const r of removed) {
    const rr = new Set(refsOf(r.rec))
    for (const x of added) {
      const d = near(r.rec, x.rec)
      const shared = refsOf(x.rec).some((y) => rr.has(y))
      const sameName = fold(r.rec.name || '') === fold(x.rec.name || '')
      if ((shared && d <= 2000) || (sameName && d <= pairRadiusM) || (d <= 30 && shareWord(r.rec.name, x.rec.name))) cands.push({ r, x, d })
    }
  }
  cands.sort((p, q) => p.d - q.d || (p.r.key < q.r.key ? -1 : p.r.key > q.r.key ? 1 : 0) || (p.x.key < q.x.key ? -1 : 1))
  const usedR = new Set()
  const usedA = new Set()
  for (const { r, x, d } of cands) {
    if (usedR.has(r.key) || usedA.has(x.key)) continue
    usedR.add(r.key)
    usedA.add(x.key)
    const from = idOf(r.rec, keyBy)
    const to = idOf(x.rec, keyBy)
    pairs.push({ kind: 'reidentified', key: r.key, keyAfter: x.key, subtype: subtypeOf(r.rec, x.rec), distanceM: Math.round(d),
      before: slim(r.rec), after: slim(x.rec), alias: from && to && from !== to ? { from, to } : undefined })
  }
  // A removal whose reference now sits in a record that was there before (or that has the same name close by) was
  // merged into it.
  // Survivors in key order, and ties broken by key, so the order the source answered in never changes the result.
  const survivors = [...A].filter(([k]) => B.has(k)).map(([k, rec]) => ({ key: k, rec, before: B.get(k) }))
    .sort((p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : 0))
  for (const r of removed) {
    if (usedR.has(r.key)) continue
    const rr = new Set(refsOf(r.rec))
    let best = null
    for (const s of survivors) {
      const d = near(r.rec, s.rec)
      const byRef = refsOf(s.rec).some((y) => rr.has(y)) && !refsOf(s.before).some((y) => rr.has(y))
      const byName = fold(r.rec.name || '') === fold(s.rec.name || '') && d <= pairRadiusM
      if ((byRef || byName) && (!best || d < best.d)) best = { s, d, byRef }
    }
    if (best) {
      usedR.add(r.key)
      pairs.push({ kind: 'merged', key: r.key, into: idOf(best.s.rec, keyBy), via: best.byRef ? 'ref' : 'name', distanceM: Math.round(best.d), before: slim(r.rec), after: slim(best.s.rec) })
    }
  }
  // An addition that shares a reference with a record that was there before was split from it.
  for (const x of added) {
    if (usedA.has(x.key)) continue
    const xr = new Set(refsOf(x.rec))
    let from = null
    for (const s of survivors) {
      if (!refsOf(s.before).some((y) => xr.has(y))) continue
      if (!from || near(x.rec, s.rec) < near(x.rec, from.rec)) from = s // the nearest, then the smallest key
    }
    if (from) {
      usedA.add(x.key)
      pairs.push({ kind: 'split', key: x.key, from: idOf(from.rec, keyBy), distanceM: Math.round(near(x.rec, from.rec)), before: slim(from.before), after: slim(x.rec) })
    }
  }
  const byKey = (p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : 0)
  return {
    added: added.filter((x) => !usedA.has(x.key)).map((x) => ({ kind: 'added', key: x.key, after: slim(x.rec), rec: x.rec })).sort(byKey),
    removed: removed.filter((r) => !usedR.has(r.key)).map((r) => ({ kind: 'removed', key: r.key, before: slim(r.rec), rec: r.rec })).sort(byKey),
    changed: changed.sort(byKey),
    pairs: pairs.sort((p, q) => byKey(p, q) || (p.kind < q.kind ? -1 : 1)),
    quiet: Object.fromEntries(Object.entries(quiet).sort()),
    unchanged,
    counts: { before: B.size, after: A.size },
  }
}
