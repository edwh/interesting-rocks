// The weekly check's routine changes go onto the map by themselves; anything odd waits for the owner (decision I-91; Edward,
// 29 December 2026, asked whether to on the rules below: "yes").
//
// A whole layer waits when many of its places would go, get new ids, or lose their photos or descriptions at once, or when the
// app's data build refuses it (the alarms of rules.mjs); a layer whose source failed is simply left as it is. A single place
// waits, and the rest of its layer does not, when its photo's credit or licence changed, its new name shares no word with the old,
// it looks like another place under the same entry, it clashes with a correction made by hand, or it would go although somebody has
// marked, reported, photographed or written about it. A place that waits keeps its accepted record. That record stays the checker's
// starting point too, so the same change is found again each week until it is approved (check.mjs approve) or the source takes it back.
//
// The email about what waits begins, as every email from an assistant must, with NOTE (mail.mjs):
// (This email was written and sent by an AI assistant on Edward's behalf.)
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { stableId } from '../../layers/stable-id.mjs'
import { acceptRun, undoAccept } from './accept.mjs'
import { noteAnswers, putItems, readAnswers, reviewLink, versionOf } from './answers.mjs'
import { sendMail } from './mail.mjs'
import { loadConfig } from './config.mjs'
import { toolPaths } from './check-run.mjs'
import { copyFile, readJson, writeJson } from './util.mjs'

const LAYER_ALARM = /^(loss|churn|about|photos|failed|app):/
/** The date and revision only: it holds no judgement of the data, and the date moves on by itself. */
const IGNORED = new Set(['app:stale-revision'])

/** The id the build gives a work record (scripts/build-layers.mjs, but for its rare renaming of clashes). */
export const idOf = (r) => stableId(r) || String(r.id || r.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Why one change waits, or null when it is routine. used: the ids of places somebody has a mark or anything else on; null: not known. */
export function whyHeld(f, used) {
  const said = (re) => (f.reasons || []).some((r) => re.test(r))
  if (said(/licence or credit/)) return 'the credit or licence of its photo changed'
  if (said(/looks like vandalism/)) return 'the new name looks like vandalism'
  if (said(/shares no word/)) return 'the new name has nothing in common with the old one'
  if (said(/more than 2 km/)) return 'it moved more than 2 km'
  if (f.kind === 'changed' && f.mark?.verdict === 'orphaned') return 'it was renamed and moved, so it may be another place now'
  if (f.override && (f.override.case === 'contradicted' || f.override.case === 'removed')) return 'it clashes with a correction made by hand'
  if (said(/hand list is gone|hand-listed place has vanished/)) return 'it is on our own hand-made list, and its source is gone'
  if ((f.flags || []).includes('alias-old-id-back')) return 'an id we had retired is back'
  if (['removed', 'reidentified', 'merged'].includes(f.kind) && f.mark?.verdict === 'orphaned') {
    if (used === null) return 'it would go, and I could not see whether anybody has marked it'
    if (used.has(f.before?.id)) return 'it would go, but somebody has marked it or added something to it'
  }
  return null
}

/**
 * What waits in a report: { stop: [messages], layers: Map(key -> { why, failed }), places: [{ key, layer, kind, id, to, name, now, why }] }.
 * failed: the layer waits only because a source of it did not answer, which alert.mjs tells of when it lasts.
 */
export function sortReport(findings, used, { approved = new Map(), config = [], layersToo = {}, buildChecks = false } = {}) {
  const stop = [], layers = new Map(), places = new Map()
  for (const a of findings.alarms) {
    if (IGNORED.has(a.code) || a.code.startsWith('credit:')) continue
    // What the app's build says of the data as a whole was said of everything together; the real build says it again of what is applied.
    if (buildChecks && a.code.startsWith('app:') && !a.layers?.length) continue
    if (!a.layers?.length || !LAYER_ALARM.test(a.code)) { stop.push(a.message); continue }
    const failed = a.code.startsWith('failed:')
    for (const l of a.layers) {
      const old = layers.get(l)
      layers.set(l, { why: [old?.why, a.message].filter(Boolean).join('; '), failed: failed && old?.failed !== false, alarms: [...(old?.alarms || []), [a.code, a.count]] })
    }
  }
  // An approval is for what was shown: another version of it waits again.
  for (const [l, v] of [...layers]) if (!v.failed && approved.get(`layer:${l}`) === versionOf({ layer: l, ...v })) layers.delete(l)
  for (const [l, why] of Object.entries(layersToo)) layers.set(l, { why: [layers.get(l)?.why, why].filter(Boolean).join('; '), failed: false })
  // A waiting layer that takes places out of others (its "claims") would change with them, so they wait with it.
  const name = (k) => config.find((c) => c.key === k)?.name || k
  for (const [l, v] of [...layers]) {
    if (v.failed || v.withLayer) continue
    for (const from of config.find((c) => c.key === l)?.claims?.from || []) if (!layers.has(from)) layers.set(from, { why: `it waits with ${name(l)}, which takes places from it`, failed: false, withLayer: l })
  }
  const see = (f, layer) => {
    if (layers.has(layer)) return
    const why = whyHeld(f, used), id = f.before?.id || f.after?.id, key = `${layer}/${id}`
    if (!why || places.has(key)) return
    const b = f.before || {}, a = f.after || {}
    const x = { key, layer, kind: f.kind, id, ...(f.kind === 'reidentified' ? { to: a.id } : {}), name: b.name || a.name, ...(a.name && b.name && a.name !== b.name ? { now: a.name } : {}),
      ...(b.ll || a.ll ? { ll: b.ll || a.ll } : {}), ...(a.ll && b.ll && f.distanceM ? { llNow: a.ll, distanceM: f.distanceM } : {}), url: [a.url, b.url].find((u) => /^https:\/\//.test(u || '')), why }
    if (approved.get(key) !== versionOf(x)) places.set(key, x)
  }
  for (const l of findings.layers) for (const f of l.changes || []) see(f, l.key)
  // Clashes with corrections made by hand are only seen at the sources, whose changes are keyed by the reference the id is made of.
  for (const s of findings.sources) {
    for (const f of s.changes || []) if (f.override) see({ ...f, before: f.before && { ...f.before, id: f.key }, after: f.after && { ...f.after, id: f.key } }, f.override.layer)
  }
  return { stop, layers, places: [...places.values()] }
}

/** A fetched source with the waiting places as they were. */
export function withHeld(before, after, places) {
  const keep = new Set(places.map((p) => p.id)), drop = new Set(places.flatMap((p) => (p.to ? [p.id, p.to] : [p.id])))
  return [...after.filter((r) => !drop.has(idOf(r))), ...before.filter((r) => keep.has(idOf(r)))]
}

const run = (cmd, args, cwd, env = process.env) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 27, timeout: 45 * 60000 })
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim() }
}
const lastLine = (s) => s.split('\n').filter(Boolean).at(-1)?.slice(0, 300) || 'no message'

/** The ids of places people have something on, from CHECKER_USED_COMMAND (one id a line), or null when it cannot be read. */
export function usedIds(env = process.env) {
  if (!env.CHECKER_USED_COMMAND) return null
  const r = spawnSync('bash', ['-c', env.CHECKER_USED_COMMAND], { encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26 })
  const ids = (r.stdout || '').split('\n').map((l) => l.trim()).filter((l) => /^[a-z0-9][a-z0-9_-]*$/.test(l))
  return r.status === 0 && ids.length ? new Set(ids) : null
}

/** The built places by id, and every id a phone or the server can still find: those, and the old ids that lead to one of them. */
function built(repo) {
  const places = new Map(), byLayer = new Map()
  for (const m of readJson(path.join(repo, 'data', 'layers.json'), [])) {
    byLayer.set(m.key, new Set())
    for (const f of m.files || []) for (const r of readJson(path.join(repo, f.file), [])) { places.set(r.id, r); byLayer.get(m.key).add(r.id) }
  }
  const lead = Object.assign({}, ...['id-aliases.built.json', 'id-aliases.json'].map((f) => readJson(path.join(repo, 'scripts', 'layers', f), {})))
  return { places, byLayer, lead, known: new Set([...places.keys(), ...Object.keys(lead).filter((a) => places.has(lead[a]))]) }
}
const shown = (r) => r && JSON.stringify([r.name, r.ll, r.photos, r.lic])

// What I suggest for each reason, and whether that comes to a yes or a no.
const ADVICE = [[/credit or licence/, 'let it through if the new credit looks right', 'yes'], [/nothing in common/, 'compare the two names first'], [/another place/, 'let it through: it is still the same entry at its source', 'yes'],
  [/more than 2 km/, 'look at it on the map first'], [/vandalism/, 'keep what we have', 'no'], [/correction made by hand/, 'keep our correction unless the source is better now', 'no'],
  [/marked/, 'keep it unless the place really has gone', 'no'], [/hand-made list/, 'keep it until its new record is found', 'no']]
/** { text, answer } for one thing that waits. */
export function adviceFor(h) {
  if (!h.id) return { text: 'keep it as it is until Claude has looked into it', answer: 'no' }
  if (/(\u2026|\.\.\.)$/.test(h.now || '') && !/(\u2026|\.\.\.)$/.test(h.name || '')) return { text: 'keep the name we have: the new one is only the start of a longer text', answer: 'no' }
  const a = ADVICE.find(([re]) => re.test(h.why))
  return { text: a?.[1], answer: a?.[2] }
}
/** What waits, as the email numbers it: more than five places of one layer waiting for the same reason are one item. */
export function heldItems(held) {
  const by = new Map()
  for (const k of Object.keys(held).sort()) { const h = held[k], g = h.id ? `${h.layer}|${h.why}` : k; by.set(g, [...(by.get(g) || []), h]) }
  return [...by.values()].flatMap((g) => (g.length > 5 ? [g] : g.map((h) => [h])))
}

const sentence = (t) => `${t[0].toUpperCase()}${t.slice(1).replace(/\.$/, '')}.`
/** One line of at most `max` characters: the page refuses the whole list for one text that is longer or has a control character in it. */
const clip = (t, max) => { const x = t && [...String(t).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()]; return x && (x.length > max ? `${x.slice(0, max - 1).join('')}\u2026` : x.join('')) }
/** What waits, as the page on the server takes it. */
export function pageItems(held, layerName) {
  return heldItems(open(held)).flatMap((g) => g.filter((h) => h.layer).map((h) => {
    const { text, answer } = adviceFor(h)
    return { key: h.key, version: h.version, layer: h.layer, layerName: clip(layerName(h.layer), 200), kind: h.id ? h.kind : 'layer', id: h.id, name: clip(h.name, 200), now: clip(h.now, 200), ll: h.ll, llNow: h.llNow, distanceM: h.distanceM,
      why: clip(sentence(h.why), 1000), suggestion: text && sentence(text), suggested: answer, url: h.url, group: g.length > 1 ? clip(`${h.layer}: ${h.why}`, 200) : undefined }
  }))
}
/** What still needs an answer. */
const open = (held) => Object.fromEntries(Object.entries(held).filter(([, h]) => !h.declined && !h.approved))

/** The email about what waits, for mail.mjs, or null when nothing new does. link: the page where it is answered, or null. */
export function heldMessage(held, applied, layerName, link = null) {
  const items = heldItems(open(held)), many = items.length !== 1
  if (!items.some((g) => g.some((h) => !h.told))) return null
  const answerable = items.some((g) => g[0].layer)
  return {
    subject: `Interesting Rocks: ${many ? `${items.length} map changes are` : 'one map change is'} waiting for you`,
    heading: many ? `${items.length} map changes are waiting for you` : 'One map change is waiting for you',
    paras: [`This week's changes to the map's data are ${applied ? 'on the website, except for what is below' : 'not on the map yet'}. Nobody sent these in: they come from the map's own automatic check of its data sources.`],
    items: items.map((g) => {
      const h = g[0], still = g.every((x) => x.told) ? ' (still waiting)' : '', suggestion = adviceFor(h).text
      if (g.length > 1) return { title: `${g.length} places in ${layerName(h.layer)}${still}`, lines: [`Such as ${g.slice(0, 3).map((x) => x.name + (x.now ? ` (now "${x.now}")` : '')).join('; ')}.`, `For each of them: ${h.why}.`], suggestion: suggestion && sentence(suggestion) }
      return { title: `${h.id ? h.name : h.layer ? `The whole layer ${layerName(h.layer)}` : 'Everything'}${still}`, sub: h.id ? layerName(h.layer) : undefined, ...(h.now ? { now: h.now } : {}),
        lines: [sentence(h.why) + (h.distanceM ? ` Its pin would move ${h.distanceM} m.` : '')], suggestion: suggestion && sentence(suggestion) }
    }),
    after: [`Until you decide, the map keeps what it had.${answerable && !link ? ' To answer, tell Claude in the Interesting Rocks session which ones to let through.' : ''}`],
    ...(link && answerable ? { link, button: 'Say yes or no', lasts: 'The button signs you in and opens the list. What you say yes to is on the website by the next morning.' } : {}),
    small: "This comes automatically from the map's weekly check of its data sources. Nobody reads replies to it.",
  }
}

/** Applies the routine part of a finished run, and tells the owner of what waits. Returns lines for the log. */
export function autoApply({ repo, configFile, toolDir, run: name, clock = () => new Date(), send = sendMail, env = process.env, used = usedIds(env), node = process.execPath, publish = env.CHECKER_PUBLISH_COMMAND, page = { put: putItems, link: reviewLink } }) {
  const config = loadConfig(configFile), p = toolPaths(repo, config, toolDir), runDir = path.join(p.runs, name)
  const info = readJson(path.join(runDir, 'run.json')), { findings } = readJson(path.join(runDir, 'report.json'))
  const layers = readJson(path.join(repo, 'scripts', 'layers.config.json'), [])
  const file = path.join(p.dir, 'held.json'), was = readJson(file, {}), log = []
  const approved = new Map(Object.keys(was).filter((k) => was[k].approved).map((k) => [k, was[k].version])), layersToo = {}
  const before = built(repo)
  // A mark kept under an old id is a mark on the place it leads to.
  const marked = used && new Set([...used, ...[...used].map((id) => before.lead[id]).filter(Boolean)])
  let s, outcome
  const undo = (id) => {
    const u = undoAccept({ repo, configFile, toolDir, id, clock })
    if (u.ok && config.auto?.aliases) run(node, [config.auto.aliases], repo)
    return u
  }
  const once = () => {
    s = sortReport(findings, marked, { approved, config: layers, layersToo, buildChecks: !!config.auto?.appBuild })
    if (s.stop.length) return { why: s.stop.join('; ') }
    const chosen = Object.keys(info.layerSources).filter((l) => !s.layers.has(l) && info.layerSources[l].some((x) => info.sourcesOk.includes(x)))
    // A source that a waiting layer reads too is left for that layer.
    const waiting = new Set([...s.layers.keys()].flatMap((l) => info.layerSources[l] || []))
    const only = info.sourcesOk.filter((x) => !waiting.has(x))
    if (!chosen.length || !only.length) return { nothing: true }
    const from = path.join(runDir, 'sources-auto')
    fs.rmSync(from, { recursive: true, force: true })
    fs.mkdirSync(from, { recursive: true })
    for (const src of only) {
      const fetched = path.join(runDir, 'sources', `${src}.json`), old = readJson(path.join(p.baseline, `${src}.json`), []), now = readJson(fetched), ids = new Set([...old, ...now].map(idOf))
      // By id in every source, not only the layer's own: a layer can take places from another's source.
      const mine = s.places.filter((x) => ids.has(x.id))
      if (!mine.length) copyFile(fetched, path.join(from, `${src}.json`))
      else fs.writeFileSync(path.join(from, `${src}.json`), JSON.stringify(withHeld(old, now, mine)))
    }
    const a = acceptRun({ repo, configFile, toolDir, run: name, layers: chosen, alarms: info.alarms.map((x) => x.code), clock, node, sourceDir: from, onlySources: only })
    if (!a.ok) return { why: a.message.split('\n')[0] }
    // Did what waits really stay as it was? If not, its whole layer waits.
    const now = built(repo), again = {}
    for (const x of s.places) if (before.places.has(x.id) && shown(now.places.get(x.id)) !== shown(before.places.get(x.id))) again[x.layer] = `${x.name}: ${x.why}, and it could not be held back by itself`
    if (Object.keys(again).length) {
      const u = undo(a.id)
      if (!u.ok) return { why: `a place that should wait changed, and putting it back failed (${u.message})` }
      if (Object.keys(again).every((l) => l in layersToo)) return { why: `${Object.values(again)[0]}. Everything was put back as it was` }
      Object.assign(layersToo, again)
      return { again: true }
    }
    const wrong = []
    const step = (what, r) => { if (!r.ok) wrong.push(`${what}: ${lastLine(r.out)}`) }
    for (const [l, v] of s.layers) {
      const gone = v.failed ? [] : [...(before.byLayer.get(l) || [])].filter((id) => !now.places.has(id))
      if (gone.length) wrong.push(`${gone.length} places of ${l}, which should wait, would be gone`)
    }
    if (!wrong.length && config.auto?.aliases) step('the old ids could not be worked out', run(node, [config.auto.aliases], repo))
    if (!wrong.length && used) {
      const after = built(repo).known, lost = [...used].filter((id) => before.known.has(id) && !after.has(id) && ![...approved.keys()].some((k) => k.endsWith(`/${id}`)))
      if (lost.length) wrong.push(`${lost.length} places that people have marked would be lost (${lost.slice(0, 5).join(', ')})`)
    }
    if (!wrong.length && config.auto?.appBuild) step("the app's data build refused it", run(node, config.auto.appBuild, repo))
    if (!wrong.length && publish) step('it could not be published', run('bash', ['-c', publish], repo, env))
    if (!wrong.length) return { applied: only.length }
    const u = undo(a.id)
    // the app's data goes back with the rest, for whoever builds an app next
    if (u.ok && config.auto?.appBuild) run(node, config.auto.appBuild, repo)
    return { why: `${wrong[0]}. ${u.ok ? 'Everything was put back as it was' : `Putting it back failed too (${u.message})`}` }
  }
  do outcome = once(); while (outcome.again)

  // What waits in a layer that was not read this time was not seen again, and still waits.
  const reached = new Set(findings.layers.filter((l) => l.status === 'checked' || l.status === 'partly checked').map((l) => l.key))
  const held = Object.fromEntries(Object.entries(was).filter(([, h]) => h.layer && !reached.has(h.layer)))
  const hold = (h) => {
    const version = versionOf(h), old = was[h.key]
    // Another version is another question: what was said of the old one does not count for it.
    held[h.key] = { since: clock().toISOString(), ...(old && old.version === version ? old : {}), ...h, version }
  }
  // A layer whose source only failed is told of by alert.mjs, once it has been dead for a day.
  for (const [layer, l] of s.layers) if (!l.failed && !l.withLayer) hold({ key: `layer:${layer}`, layer, why: l.why, alarms: l.alarms })
  for (const x of s.places) hold(x)
  if (outcome.why) {
    held.stop = { key: 'stop', why: outcome.why, since: clock().toISOString() } // told every time: nothing at all went on
    for (const [k, h] of Object.entries(was)) if (h.approved) held[k] ||= h // an approval is not used up
    log.push(`not applied: ${outcome.why}`)
  } else if (outcome.nothing) log.push('nothing to apply')
  else log.push(`applied ${name}: ${outcome.applied} sources, with ${s.places.length} places and ${s.layers.size} layers held back${publish ? '; published' : ''}`)
  const layerName = (k) => layers.find((l) => l.key === k)?.name || k
  const sent = page.put(name, pageItems(held, layerName), env)
  if (!sent.ok && !sent.off) log.push(`the review page could NOT be given the list: ${sent.error}`)
  let m = heldMessage(held, !!outcome.applied, layerName)
  // The button only when the page has the list.
  if (m && sent.ok) m = heldMessage(held, !!outcome.applied, layerName, page.link(env))
  if (m) {
    const r = send(m)
    if (r.ok) for (const h of Object.values(held)) h.told ||= clock().toISOString()
    log.push(r.ok ? `told the owner: ${m.subject}` : `the owner could NOT be told (${m.subject}): ${r.error}`)
  }
  writeJson(file, held)
  return log
}

/** Reads what the owner answered on the page into held.json. Returns { log, jobs }: the jobs whose changes were let through. */
export function takeAnswers({ repo, configFile, toolDir, env = process.env }) {
  const config = loadConfig(configFile), file = path.join(toolPaths(repo, config, toolDir).dir, 'held.json'), held = readJson(file, {})
  const r = readAnswers(env), n = noteAnswers(held, r.answers)
  if (n) writeJson(file, held)
  return { log: [...(n ? [`${n} answers read from the review page`] : []), ...(r.ok || r.off ? [] : [`the answers on the review page could NOT be read: ${r.error}`])], jobs: jobsOf(repo, config, Object.values(held).filter((h) => h.approved).map((h) => h.layer)) }
}
function jobsOf(repo, config, layerKeys) {
  const layers = readJson(path.join(repo, 'scripts', 'layers.config.json'), [])
  const srcs = new Set(layerKeys.flatMap((k) => { const l = layers.find((x) => x.key === k); return l ? l.sources || [l.key] : [] }))
  return config.jobs.filter((j) => j.writes.some((w) => srcs.has(w))).map((j) => j.name)
}

/** Lets waiting changes through at the next run. which: keys, numbers as the email gave them, or ['all']. */
export function approve({ repo, configFile, toolDir, which }) {
  const config = loadConfig(configFile), file = path.join(toolPaths(repo, config, toolDir).dir, 'held.json'), held = readJson(file, {}), items = heldItems(open(held))
  const pick = which.includes('all') ? Object.keys(held).filter((k) => k !== 'stop') : which.flatMap((w) => (/^\d+$/.test(w) ? (items[w - 1] || [{}]).map((h) => h.key) : [w]))
  if (!pick.length || pick.some((k) => !held[k] || k === 'stop')) return { ok: false, message: `not something that can be approved. Waiting: ${items.map((g, i) => `${i + 1} ${g[0].key}${g.length > 1 ? ` and ${g.length - 1} more` : ''}`).join('; ') || 'nothing'}` }
  for (const k of pick) { held[k].approved = true; delete held[k].declined }
  writeJson(file, held)
  const jobs = jobsOf(repo, config, pick.map((k) => held[k].layer)).join(',')
  return { ok: true, message: `approved: ${pick.join(', ')}. It goes on at the next daily run, or now with: check.mjs run --auto --only ${jobs} --force ${jobs}` }
}
