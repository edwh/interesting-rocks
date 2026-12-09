// The rules that sort each change: routine (safe to take), judgement (a person, or the advisory AI step, should
// look), alarm (stop and examine before accepting). Each finding carries the reasons the rules gave. Also the health
// check of a fetched source: a source that errors, times out, answers partly or shrinks sharply is a failed check,
// and a failed check never produces removals.
import { fold } from '../../../core/src/text/fold.ts'
import { compareSets, primaryRef, refsOf } from './compare.mjs'
import { markVerdict, placeIndex, SAME_NAME_MAX_M } from './marks.mjs'
import { metres } from './util.mjs'

// Decided thresholds (README beside this file says why).
export const THRESHOLDS = {
  failShrinkShare: 0.1, // a source returning over 10 percent fewer records than its accepted copy is a failed check...
  failShrinkMin: 10, // ...when that is at least 10 records (or when it returns none at all)
  lossAlarmShare: 0.03, // removals of over 3 percent of a source or layer raise an alarm...
  lossAlarmMin: 10, // ...when at least 10 places
  lossAlarmAbs: 100, // and removals of 100 places or more always raise it, whatever the share (31,470 listed buildings)
  retryShrinkShare: 0.01, // a source whose log shows retries and that returns over 1 percent fewer records...
  retryShrinkMin: 5, // ...and at least 5 fewer is a failed check: the retries may have cut a page run short
  quietMoveM: 3, // a shift under 3 m is noise (coordinates rounded to 5 decimals are about 1 m apart)
  pairRadiusM: 150, // a removal and an addition of the same name this close are one place re-identified
}

// Lines in a fetch script's output that mean it carried on after a part of the fetch failed. Text is matched
// anywhere in a line, a regular expression as it is. Each is a line one of the fetch scripts prints:
// interests/layers.py "fetch failed", interests/run.py "layer failed", rocks "WIKIDATA FAILED", ghostsigns geo.py
// and geo2.py "stop <query> <page> <error>" (but not with "HTTP Error 400", which is how Geograph ends a search at
// its 1,000-result cap, seen in every real run), greenman/geograph.mjs "fetch failed <url>", interests/build.py
// "pc fail" (regions not looked up), sculpture "photo lookup failed", plaques "Overpass unavailable".
// Not here: sculpture's "OSM elements not found ... check by hand", which reports a real deletion (a hand-listed
// place losing its source record is a judgement item of its own).
export const FAIL_MARKERS = ['fetch failed', 'layer failed', 'FAILED', 'Traceback (most recent call last)', 'failed on every endpoint',
  'Overpass failed', 'overpass tile failed', 'Wikidata query failed', /^\s*stop\s(?!.*HTTP Error 400\b)/, 'pc fail', 'photo lookup failed', 'Overpass unavailable']

// Lines that show a request was tried again (it may then have worked): "retry", "retrying", plaques' "http error",
// rocks' "overpass fail".
export const RETRY_MARKERS = [/\bretry(ing)?\b/i, 'http error', 'overpass fail']

const hit = (line, m) => (m instanceof RegExp ? m.test(line) : line.includes(m))

/** Was this fetch a usable answer? Returns { ok, reason }. */
export function sourceHealth({ exitCode, timedOut, timeoutMinutes, log = '', outputOk, before, after }, t = THRESHOLDS, markers = FAIL_MARKERS, retries = RETRY_MARKERS) {
  if (timedOut) return { ok: false, reason: `took longer than ${timeoutMinutes} minutes and was stopped` }
  if (exitCode !== 0) return { ok: false, reason: `exited with code ${exitCode}` }
  if (!outputOk) return { ok: false, reason: 'wrote no readable file of records' }
  const lines = String(log).split('\n')
  for (const line of lines) {
    if (markers.some((x) => hit(line, x))) return { ok: false, reason: `answered only in part: "${line.trim().slice(0, 160)}"` }
  }
  const retried = lines.find((line) => retries.some((x) => hit(line, x)))
  if (typeof before === 'number' && typeof after === 'number' && before > 0) {
    const lost = before - after
    const pct = Math.round((100 * lost) / before)
    if (after === 0 || (lost / before > t.failShrinkShare && lost >= t.failShrinkMin)) {
      return { ok: false, reason: `returned ${after} records against ${before} last time (${pct} percent fewer)` }
    }
    if (retried && lost / before > (t.retryShrinkShare ?? 0.01) && lost >= (t.retryShrinkMin ?? 5)) {
      return { ok: false, reason: `had to retry ("${retried.trim().slice(0, 100)}") and returned ${after} records against ${before} last time: possibly cut short` }
    }
  }
  // A usable answer; when it needed retries, the line is kept, so a record losing its photos or text needs judgement.
  return retried ? { ok: true, retried: retried.trim().slice(0, 160) } : { ok: true }
}

const META = new Set(['by', 'date', 'from', 'addNote', 'hide'])
const normKey = (k) => refsOf({ src: k })[0] || k

/** overrides.json as { layer: Map(normalised key -> { key, fields }) }. */
export function overridesIndex(overrides = {}) {
  const out = {}
  for (const [layer, entries] of Object.entries(overrides)) {
    out[layer] = new Map()
    for (const [key, fields] of Object.entries(entries || {})) out[layer].set(normKey(key), { key, fields })
  }
  return out
}

function overrideFor(rec, layers, index) {
  if (!rec || !index) return null
  const keys = [rec.src, rec.id, primaryRef(rec), ...refsOf(rec)].filter(Boolean).map(normKey)
  for (const L of layers) {
    const m = index[L]
    if (!m) continue
    for (const k of keys) if (m.has(k)) return { layer: L, ...m.get(k) }
  }
  return null
}

const same = (f, a, b) => {
  if (a === undefined || b === undefined) return a === b
  if (f === 'll') return Array.isArray(a) && Array.isArray(b) && metres(a, b) < THRESHOLDS.quietMoveM
  if (f === 'name') return fold(String(a)) === fold(String(b))
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The source caught up with an owner's correction, contradicted it, removed its record, or only touched it. */
function overrideCase(finding, entry) {
  if (finding.kind === 'removed' || finding.kind === 'merged' || finding.kind === 'reidentified') return 'removed'
  const fields = Object.keys(entry.fields).filter((f) => !META.has(f))
  const b = finding.recBefore || {}
  const a = finding.rec || {}
  if (fields.length && fields.every((f) => same(f, a[f], entry.fields[f])) && !fields.every((f) => same(f, b[f], entry.fields[f]))) return 'caught-up'
  if (fields.some((f) => !same(f, b[f], a[f]) && !same(f, a[f], entry.fields[f]))) return 'contradicted'
  return 'touched'
}

const GENERIC = new Set(['statue', 'sculpture', 'memorial', 'monument', 'figure', 'artwork', 'with', 'from', 'saint', 'church', 'house', 'plaque'])
const words = (n) => new Set((fold(String(n)).match(/[a-z]{4,}/g) || []).filter((w) => !GENERIC.has(w)))
const VANDAL = /https?:|www\.|\b(fuck|shit|cunt|wank|penis)\b|(.)\2{5,}/i
function oddRename(a, b) {
  if (VANDAL.test(String(b)) && !VANDAL.test(String(a))) return 'the new name looks like vandalism'
  const x = words(a)
  const y = words(b)
  if (x.size && y.size && ![...x].some((w) => y.has(w))) return 'the new name shares no word with the old one'
  return null
}
const kindOf = (r) => (r && (r.kind || r.group || r.grade)) || ''
const RANK = { routine: 0, judgement: 1, alarm: 2 }
const raise = (f, cls, reason) => {
  if (RANK[cls] > RANK[f.class]) f.class = cls
  f.reasons.push(reason)
}
const hadRef = (src) => refsOf({ src }).length > 0
const has = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '')
/** What a changed record had and now lacks entirely: its photos, its description ('about'). */
export function detailLost(change) {
  if (change.kind !== 'changed' || !change.recBefore || !change.rec) return []
  const out = []
  if (has(change.recBefore.about) && !has(change.rec.about)) out.push('description')
  if (has(change.recBefore.photos) && !has(change.rec.photos)) out.push('photos')
  return out
}

const QUESTIONS = {
  reidentified: 'Is the removed place the same real place as the added one (re-identified at the source), so that marks on it should follow?',
  rename: 'Is the new name a genuine rename of the same place, rather than vandalism or a mistake at the source?',
  'caught-up': "The owner corrected this record and the source now gives the corrected value. Does the source now agree with the owner's correction, so that the correction is no longer needed?",
  contradicted: "The owner corrected this record and the source has since changed the corrected field to another value. Is the source's new value better than the owner's correction?",
}
export const edgeQuestion = (layer) => `Does this new record belong in the layer "${layer?.name || layer?.key}", described as: "${layer?.description || ''}"?`
export const candidateQuestion = (layer) => `Should this place be added to the hand-curated layer "${layer?.name || layer?.key}", described as: "${layer?.description || ''}"?`

/** Sort one change. ctx: { level, curated, layer (config), knownKinds, overrides, layers, aliases }. */
export function classify(change, ctx) {
  const f = { ...change, class: 'routine', reasons: [], flags: [] }
  const k = change.kind
  if (k === 'added') {
    if (ctx.curated) raise(f, 'routine', 'the hand list gained a place')
    else if (ctx.knownKinds?.size && kindOf(change.rec) && !ctx.knownKinds.has(kindOf(change.rec))) {
      raise(f, 'judgement', `a kind of place this layer did not have before ("${kindOf(change.rec)}")`)
      f.judge = { case: 'edge', question: edgeQuestion(ctx.layer) }
    } else raise(f, 'routine', 'new at the source')
  } else if (k === 'removed') {
    if (ctx.curated) raise(f, 'judgement', 'a place on the hand list is gone from its source record')
    else raise(f, 'routine', 'gone from the source')
  } else if (k === 'reidentified') {
    raise(f, 'judgement', `looks like the same place under a new source record${change.alias ? ` (${change.alias.from} to ${change.alias.to})` : ''}`)
    f.judge = { case: 'reidentified', question: QUESTIONS.reidentified }
  } else if (k === 'merged') {
    if (change.via === 'name') {
      // Only a name and a place in common: the survivor did not take the removed record's reference, so this may as
      // well be a removal beside a namesake (many war memorials and plaques have same-name neighbours).
      raise(f, 'judgement', `gone from the source; ${change.into}, with the same name, is ${change.distanceM} m away (merged, or removed?)`)
    } else if (fold(change.before?.name || '') === fold(change.after?.name || '')) raise(f, 'routine', `merged at the source into ${change.into}, which has the same name`)
    else {
      raise(f, 'judgement', `merged at the source into ${change.into}, which has another name`)
      f.judge = { case: 'reidentified', question: QUESTIONS.reidentified }
    }
  } else if (k === 'split') {
    raise(f, 'judgement', `a new record shares a source reference with ${change.from} (split at the source?)`)
  } else {
    const a = new Set(change.aspects)
    if (a.has('photos-recredited') || a.has('licence')) raise(f, 'alarm', 'the licence or credit this record carries changed')
    if (a.has('renamed')) {
      const odd = oddRename(change.before?.name, change.after?.name)
      if (odd) { raise(f, 'judgement', odd); f.judge = { case: 'rename', question: QUESTIONS.rename } }
    }
    if (a.has('moved') && change.distanceM > SAME_NAME_MAX_M) raise(f, 'judgement', `moved ${change.distanceM} m, more than 2 km`)
    if (a.has('id-changed')) raise(f, 'judgement', `the same source record now has a new id (${change.before?.id} to ${change.after?.id}): an alias may be needed`)
    if (a.has('sources') && ctx.curated && hadRef(change.before?.src) && !hadRef(change.after?.src)) {
      raise(f, 'judgement', 'the source record of a hand-listed place has vanished (deleted or merged?)')
    }
    const lost = detailLost(change)
    if (lost.length && ctx.retried) raise(f, 'judgement', `lost its ${lost.join(' and ')} in a fetch that had to retry ("${String(ctx.retried).trim().slice(0, 80)}")`)
    if (!f.reasons.length) raise(f, 'routine', `changed at the source: ${change.aspects.join(', ')}`)
  }
  // The owner's corrections.
  const entry = overrideFor(change.recBefore || change.rec, ctx.layers || [], ctx.overrides) || overrideFor(change.rec, ctx.layers || [], ctx.overrides)
  if (entry) {
    const c = overrideCase(f, entry)
    f.override = { layer: entry.layer, key: entry.key, case: c }
    f.flags.push('override')
    const words = { 'caught-up': 'the source now matches the owner\'s correction', contradicted: 'the source changed a field the owner corrected',
      removed: 'the record the owner corrected is gone from the source', touched: 'a record the owner corrected changed' }
    raise(f, 'judgement', `${words[c]} (overrides.json: ${entry.layer} / ${entry.key})`)
    if (c === 'caught-up' || c === 'contradicted') f.judge = { case: 'override', question: QUESTIONS[c] }
  }
  // Ids named in id-aliases.json.
  if (ctx.aliases) {
    const targets = new Set(Object.values(ctx.aliases))
    const ids = [change.before?.id, change.after?.id].filter(Boolean)
    if (ids.some((x) => targets.has(x))) { f.flags.push('alias-target'); raise(f, 'judgement', 'a place that id-aliases.json points to changed') }
    if (k === 'added' && ids.some((x) => x in ctx.aliases)) { f.flags.push('alias-old-id-back'); raise(f, 'judgement', 'an id retired in id-aliases.json is back') }
  }
  return f
}

const tally = (cmp) => ({
  before: cmp.counts.before, after: cmp.counts.after, added: cmp.added.length, removed: cmp.removed.length,
  changed: cmp.changed.length, pairs: cmp.pairs.length, unchanged: cmp.unchanged, quiet: Object.values(cmp.quiet).reduce((a, b) => a + b, 0),
  merged: cmp.pairs.filter((p) => p.kind === 'merged').length,
  reidentified: cmp.pairs.filter((p) => p.kind === 'reidentified').length + cmp.changed.filter((c) => c.aspects.includes('id-changed')).length,
})
const share = (n, of) => (of ? n / of : 0)
const over = (n, of, t) => (share(n, of) > t.lossAlarmShare && n >= t.lossAlarmMin) || n >= (t.lossAlarmAbs ?? Infinity)

/**
 * The loss and churn alarms of a source or a layer. Loss: places gone, whether plainly removed or gone beside a
 * record they were paired with as merged (a removal next to a same-name neighbour looks like a merge). Churn: places
 * whose source reference or id changed, each paired with its new record: ids are a contract (people's marks are
 * keyed by them), so a mass re-keying is stopped even though every place is still there.
 */
function massAlarms(level, name, counts, layers, t, findings = []) {
  const out = []
  // Photos and descriptions lost by many places at once: what a failed batch look-up at Commons or Wikidata leaves
  // (several scripts skip a failed batch and carry on), and accepting it would strip them from the map.
  for (const [what, code] of [['description', 'about'], ['photos', 'photos']]) {
    const n = findings.filter((f) => detailLost(f).includes(what)).length
    if (over(n, counts.before, t)) {
      out.push({ code: `${code}:${level}:${name}`, level, ...(level === 'source' ? { source: name } : {}), layers, count: n,
        message: `${n} of ${counts.before} ${level === 'source' ? 'records' : 'places'} in ${name} lost their ${what === 'photos' ? 'photos' : 'description'} (${Math.round(100 * share(n, counts.before))} percent): a failed look-up?` })
    }
  }
  const what = level === 'source' ? 'records' : 'places'
  const gone = counts.removed + counts.merged
  if (over(gone, counts.before, t)) {
    out.push({ code: `loss:${level}:${name}`, level, ...(level === 'source' ? { source: name } : {}), layers, count: gone,
      message: `${name} ${level === 'source' ? 'lost' : 'would lose'} ${gone} of ${counts.before} ${what} (${Math.round(100 * share(gone, counts.before))} percent${counts.merged ? `; ${counts.merged} of them merged into another record` : ''})` })
  }
  if (over(counts.reidentified, counts.before, t)) {
    out.push({ code: `churn:${level}:${name}`, level, ...(level === 'source' ? { source: name } : {}), layers, count: counts.reidentified,
      message: `${counts.reidentified} of ${counts.before} ${what} in ${name} are under a new ${level === 'source' ? 'source reference' : 'id'} (${Math.round(100 * share(counts.reidentified, counts.before))} percent): a mass re-keying, which would move people's marks by alias or orphan them` })
  }
  return out
}
const allFindings = (cmp) => [...cmp.added, ...cmp.removed, ...cmp.changed, ...cmp.pairs]
const byOrder = (p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : p.kind < q.kind ? -1 : p.kind > q.kind ? 1 : 0)

/** One source: its health, then (only when healthy) its changes against the accepted copy, sorted by the rules. */
export function assessSource({ name, layers = [], curated = false, health, before = [], after = [], overrides, layerConfigs = {}, thresholds = THRESHOLDS }) {
  if (!health.ok) {
    return { name, status: 'failed', reason: health.reason, counts: { before: before.length }, findings: [], quiet: {},
      alarms: [{ code: `failed:${name}`, level: 'source', source: name, layers, message: `the check of ${name} failed: ${health.reason}; its layers are not checked` }] }
  }
  const cmp = compareSets(before, after, { keyBy: curated ? 'id' : 'ref', quietMoveM: thresholds.quietMoveM, pairRadiusM: thresholds.pairRadiusM })
  const knownKinds = new Set(before.map(kindOf).filter(Boolean))
  const ctx = { level: 'source', curated, knownKinds, overrides, layers, layer: layerConfigs[layers[0]], retried: health.retried }
  const findings = allFindings(cmp).map((c) => ({ ...classify(c, ctx), source: name })).sort(byOrder)
  const counts = tally(cmp)
  const alarms = massAlarms('source', name, counts, layers, thresholds, findings)
  return { name, status: 'checked', counts, findings, quiet: cmp.quiet, alarms }
}

const DEFAULT_REASONS = new Set(['gone from the source', 'new at the source'])
/**
 * Places that left one layer and arrived in another under the same id (a layer claims places from another, or drops
 * duplicates of another's) are one finding, "moved-layer", in the layer they left, not a removal there and an
 * addition here. Marks on them are kept: the id is still in the database. Changes results in place; each layer's
 * counts gain movedOut and movedIn (its removed and added counts, and so its loss alarm, are unchanged: the layer
 * itself did lose or gain the place).
 */
export function crossLayerMoves(results) {
  const added = new Map()
  for (const l of results) for (const f of l.findings || []) if (f.kind === 'added' && f.after?.id) added.set(f.after.id, { l, f })
  const drop = new Set()
  for (const l of results) {
    l.findings = (l.findings || []).map((f) => {
      const m = f.kind === 'removed' && f.before?.id ? added.get(f.before.id) : null
      if (!m || m.l === l) return f
      drop.add(m.f)
      l.counts.movedOut = (l.counts.movedOut || 0) + 1
      m.l.counts.movedIn = (m.l.counts.movedIn || 0) + 1
      const cls = RANK[m.f.class] > RANK[f.class] ? m.f.class : f.class
      const reasons = [`moved to the layer ${m.l.key} (claims or de-duplication between layers)`, ...[...f.reasons, ...m.f.reasons].filter((r) => !DEFAULT_REASONS.has(r))]
      return { kind: 'moved-layer', key: f.key, to: m.l.key, before: f.before, after: m.f.after, class: cls, reasons, flags: [...new Set([...(f.flags || []), ...(m.f.flags || [])])],
        ...(f.judge ? { judge: f.judge } : {}), layer: l.key, mark: { verdict: 'kept', to: m.l.key } }
    })
  }
  for (const l of results) l.findings = (l.findings || []).filter((f) => !drop.has(f))
  return results
}

/** One layer as the map would show it: the built places against the committed ones, by id, with the mark forecast. */
export function assessLayer({ key, layer = { key }, before = [], after = [], aliases = {}, thresholds = THRESHOLDS, curated = false, markIndex }) {
  const cmp = compareSets(before, after, { keyBy: 'id', quietMoveM: thresholds.quietMoveM, pairRadiusM: thresholds.pairRadiusM })
  const knownKinds = new Set(before.map(kindOf).filter(Boolean))
  const ctx = { level: 'layer', curated, knownKinds, layer, aliases, layers: [key] }
  // A phone looks for a mark's place among all places, of every layer (data.md 7.2): the index should be of the
  // whole built map; this layer's places alone are the fallback.
  const index = markIndex || placeIndex(after)
  const findings = allFindings(cmp).map((c) => {
    const f = { ...classify(c, ctx), layer: key }
    const old = c.kind === 'split' || c.kind === 'added' ? null : c.before
    const needsMark = c.kind === 'removed' || c.kind === 'reidentified' || c.kind === 'merged' ||
      (c.kind === 'changed' && (c.aspects.includes('moved') || c.aspects.includes('renamed') || c.aspects.includes('id-changed')))
    if (old && needsMark && Array.isArray(old.ll)) {
      f.mark = markVerdict({ id: old.id, name: old.name, ll: old.ll }, { index, aliases })
      if (c.kind === 'changed' && f.mark.verdict === 'orphaned') raise(f, 'judgement', 'marks on it would be orphaned')
    }
    return f
  }).sort(byOrder)
  const counts = tally(cmp)
  const alarms = []
  const credit = findings.filter((f) => f.class === 'alarm' && f.reasons.some((r) => /licence or credit/.test(r))).length
  if (credit) alarms.push({ code: `credit:${key}`, level: 'layer', layers: [key], count: credit, message: `${credit} places in ${key} carry a changed photo credit or licence` })
  alarms.push(...massAlarms('layer', key, counts, [key], thresholds, findings))
  const aliasCandidates = cmp.pairs.filter((p) => p.alias).map((p) => ({ ...p.alias, layer: key }))
  return { key, counts, findings, quiet: cmp.quiet, alarms, aliasCandidates }
}
