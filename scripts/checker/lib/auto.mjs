// What the check finds goes onto the map by itself (decision I-94; Edward, 29 December 2026: "Sources are authoritative. No need to
// hold changes which come from the background sync"). Nothing is held back for anybody to approve: places added, renamed, moved,
// recredited and removed all go on as the source has them. Corrections made by hand (overrides.json) are laid over the sources by the
// build, as ever.
//
// What is not a change at the source but a fault in reading it is another matter: a source that failed or answered in part, over a
// tenth of a layer gone or under new ids at once, or the photos or descriptions of many places lost at once (a failed look-up). Such
// a layer is left as it is, the rest goes on, and the owner is told once, as news and not as a question. If the map cannot be built or
// published, everything is put back as it was. The emails begin, as every email from an assistant must, with NOTE (mail.mjs):
// (This email was written and sent by an AI assistant on Edward's behalf.)
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { acceptRun, undoAccept } from './accept.mjs'
import { sendMail } from './mail.mjs'
import { loadConfig } from './config.mjs'
import { toolPaths } from './check-run.mjs'
import { readJson, writeJson } from './util.mjs'

/** Over this share of a layer (and at least this many places) gone or under new ids at once is a fault, as it is for a source. */
const FAULT_SHARE = 0.1
const FAULT_MIN = 10
/** The date and revision only: it holds no judgement of the data, and the date moves on by itself. */
const IGNORED = new Set(['app:stale-revision'])

/**
 * What in a report is a fault: { stop: [messages], layers: Map(key -> { why, failed }) }. failed: only a source of it did not answer,
 * which alert.mjs tells of when it lasts. buildChecks: the app's own build will say itself what it refuses.
 */
export function faultsIn(findings, { config = [], buildChecks = false } = {}) {
  const stop = [], layers = new Map()
  const add = (l, why, failed) => { const old = layers.get(l); layers.set(l, { why: [old?.why, why].filter(Boolean).join('; '), failed: failed && old?.failed !== false }) }
  const size = { source: Object.fromEntries(findings.sources.map((s) => [s.name, s.counts?.before])), layer: Object.fromEntries(findings.layers.map((l) => [l.key, l.counts?.before])) }
  for (const a of findings.alarms) {
    const [kind, level, name] = a.code.split(':')
    if (IGNORED.has(a.code) || kind === 'credit' || (kind === 'app' && buildChecks)) continue
    if (kind === 'loss' || kind === 'churn') {
      const before = size[level]?.[name]
      if (before && !(a.count >= FAULT_MIN && a.count / before > FAULT_SHARE)) continue // a change at the source: it goes on
    }
    if (!a.layers?.length || !['loss', 'churn', 'about', 'photos', 'failed', 'app'].includes(kind)) stop.push(a.message)
    else for (const l of a.layers) add(l, a.message, kind === 'failed')
  }
  // A layer that takes places out of others (its "claims") would change with them, so when it is left as it is they are too.
  const name = (k) => config.find((c) => c.key === k)?.name || k
  for (const [l, v] of [...layers]) {
    if (v.failed) continue
    for (const from of config.find((c) => c.key === l)?.claims?.from || []) if (!layers.has(from)) layers.set(from, { why: `it goes with ${name(l)}, which takes places from it`, failed: false, withLayer: l })
  }
  return { stop, layers }
}

const run = (cmd, args, cwd, env = process.env) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 27, timeout: 45 * 60000 })
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim() }
}
const lastLine = (s) => s.split('\n').filter(Boolean).at(-1)?.slice(0, 300) || 'no message'
const sentence = (t) => `${t[0].toUpperCase()}${t.slice(1).replace(/\.$/, '')}.`

/** The email about faults, for mail.mjs. faults: [{ layer, why }], layer absent when nothing at all went on. */
export function faultMessage(faults, layerName) {
  const all = faults.some((f) => !f.layer)
  const heading = all ? "This week's map data could not go on the map" : faults.length === 1 ? `${layerName(faults[0].layer)} could not be brought up to date` : `${faults.length} layers of the map could not be brought up to date`
  return {
    subject: `Interesting Rocks: ${heading}`, heading,
    paras: [all ? 'The map is as it was before, and nothing is lost.' : `Everything else is on the website. ${faults.length === 1 ? 'This was' : 'These were'} left as before, because what came back looks like a fault in reading the source, not a change.`],
    items: faults.map((f) => ({ title: f.layer ? layerName(f.layer) : 'Everything', lines: [sentence(f.why)] })),
    after: ['Nothing is needed from you. It is tried again at the next check, and Claude can look into it if it stays this way.'],
    small: "This comes automatically from the map's own check of its data sources. Nobody reads replies to it.",
  }
}

/** Puts a finished run on the map. Returns lines for the log. */
export function autoApply({ repo, configFile, toolDir, run: name, clock = () => new Date(), send = sendMail, env = process.env, node = process.execPath, publish = env.CHECKER_PUBLISH_COMMAND }) {
  const config = loadConfig(configFile), p = toolPaths(repo, config, toolDir), runDir = path.join(p.runs, name)
  const info = readJson(path.join(runDir, 'run.json')), { findings } = readJson(path.join(runDir, 'report.json'))
  const layers = readJson(path.join(repo, 'scripts', 'layers.config.json'), [])
  const file = path.join(p.dir, 'faults.json'), was = readJson(file, {}), log = []
  const s = faultsIn(findings, { config: layers, buildChecks: !!config.auto?.appBuild })
  const apply = () => {
    if (s.stop.length) return { why: s.stop.join('; ') }
    const chosen = Object.keys(info.layerSources).filter((l) => !s.layers.has(l) && info.layerSources[l].some((x) => info.sourcesOk.includes(x)))
    // A source that a layer left as it is reads too is left for that layer.
    const left = new Set([...s.layers.keys()].flatMap((l) => info.layerSources[l] || [])), only = info.sourcesOk.filter((x) => !left.has(x))
    if (!chosen.length || !only.length) return { nothing: true }
    const a = acceptRun({ repo, configFile, toolDir, run: name, layers: chosen, alarms: info.alarms.map((x) => x.code), clock, node, onlySources: only })
    if (!a.ok) return { why: a.message.split('\n')[0] }
    let wrong
    const step = (what, cmd, args, e) => { if (!wrong) { const r = run(cmd, args, repo, e); if (!r.ok) wrong = `${what}: ${lastLine(r.out)}` } }
    if (config.auto?.aliases) step('the old ids could not be worked out', node, [config.auto.aliases])
    if (config.auto?.appBuild) step("the app's data build refused it", node, config.auto.appBuild)
    if (publish) step('it could not be published', 'bash', ['-c', publish], env)
    if (!wrong) return { applied: only.length }
    const u = undoAccept({ repo, configFile, toolDir, id: a.id, clock })
    // the ids and the app's data go back with the rest, for whoever builds an app next
    if (u.ok && config.auto?.aliases) run(node, [config.auto.aliases], repo)
    if (u.ok && config.auto?.appBuild) run(node, config.auto.appBuild, repo)
    return { why: `${wrong}. ${u.ok ? 'Everything was put back as it was' : `Putting it back failed too (${u.message})`}` }
  }
  const outcome = apply()
  log.push(outcome.why ? `not applied: ${outcome.why}` : outcome.nothing ? 'nothing to apply' : `applied ${name}: ${outcome.applied} sources${s.layers.size ? `, with ${s.layers.size} layers left as they were` : ''}${publish ? '; published' : ''}`)

  // Told once for each layer while it lasts; told every time when nothing at all went on.
  const reached = new Set(findings.layers.filter((l) => l.status === 'checked' || l.status === 'partly checked').map((l) => l.key))
  const faults = Object.fromEntries(Object.entries(was).filter(([l]) => !reached.has(l) && !s.layers.has(l)))
  const news = outcome.why ? [{ why: outcome.why }] : []
  for (const [layer, l] of s.layers) {
    if (l.failed || l.withLayer) continue
    if (!was[layer]) news.push({ layer, why: l.why })
    faults[layer] = was[layer] || clock().toISOString()
  }
  if (news.length) {
    const m = faultMessage(news, (k) => layers.find((l) => l.key === k)?.name || k), r = send(m)
    log.push(r.ok ? `told the owner: ${m.subject}` : `the owner could NOT be told (${m.subject}): ${r.error}`)
    if (!r.ok) for (const n of news) if (n.layer) delete faults[n.layer]
  }
  writeJson(file, faults)
  return log
}
