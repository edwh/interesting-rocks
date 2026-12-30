// What people send in the app goes on the map with the automatic update: the places they add, reviewed afterwards (decisions I-92 and
// I-94), and the corrections the owner accepted (I-97).
//
// The server's list (rocks-server places-current, corrections-current) is everything that should be on the map now, whether it was
// published before or not, so it replaces the last list whole: a place he refused, or a decision he undid, is simply not in it, and a
// run that fails loses nothing. Only when the live site has been read back is the server told what is on it (places-published,
// corrections-published); that is what lets the app thank the person who sent a correction. The lists are kept in
// scripts/layers/app-places.live.json and overrides.live.json, out of git. If a step fails, the data is put back as it was and the
// owner is written to:
// (This email was written and sent by an AI assistant on Edward's behalf.)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { dataFiles } from './accept.mjs'
import { loadConfig } from './config.mjs'
import { toolPaths } from './check-run.mjs'
import { acquireLock, releaseLock } from './lock.mjs'
import { sendMail } from './mail.mjs'
import { canonicalJson, readJson, writeJson } from './util.mjs'

export const LIVE = 'scripts/layers/app-places.live.json'
export const LIVE_FIXES = 'scripts/layers/overrides.live.json'
/** A list that loses more than this many entries, and over half of them, is taken for a fault and not for refusals. */
const MANY_GONE = 20

/** rocks-server on its host: CHECKER_REVIEW_COMMAND runs it (an ssh command, in the private settings). */
const callServer = (env, args, input) => spawnSync('bash', ['-c', `${env.CHECKER_REVIEW_COMMAND} ${args}`], { input, encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26 })

const run = (cmd, args, cwd, env = process.env) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 27, timeout: 45 * 60000 })
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim() }
}
const lastLine = (s) => s.split('\n').filter(Boolean).at(-1)?.slice(0, 300) || 'no message'

/** Runs apply-corrections.mjs on the server's list, into an empty file: what is not in the list any more is then not on the map. */
function applyList({ repo, node, file, extra = [] }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rocks-from-people-'))
  const at = (f) => path.join(tmp, f)
  try {
    fs.writeFileSync(at('in.json'), JSON.stringify(file))
    fs.writeFileSync(at('overrides.json'), '{}')
    const r = run(node, ['scripts/layers/apply-corrections.mjs', at('in.json'), '--write', '--overrides', at('overrides.json'), '--app-places', at('places.json'), '--report', at('report.json'), ...extra], repo)
    if (!r.ok) return { error: `the list could not be read: ${lastLine(r.out)}` }
    return { out: r.out, overrides: readJson(at('overrides.json'), {}), places: readJson(at('places.json'), {}), report: readJson(at('report.json'), []) }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

// Each kind of thing people send: read() gives what the live file should hold, the ids to tell the server of once it is live, and
// what could not be put on the map.
const KINDS = [
  {
    name: 'places people added', on: 'CHECKER_APP_PLACES', live: LIVE, told: 'app-places-told.json', ask: 'places-current', tell: 'places-published',
    read(answer, { repo, node, clock }) {
      if (!Array.isArray(answer.places)) return null
      const r = applyList({ repo, node, file: { version: 3, exported: clock().toISOString(), changes: [], places: answer.places } })
      if (r.error) return r
      return { next: r.places, ids: Object.keys(r.places).sort(), stuck: [], log: r.out.split('\n').filter((l) => /^- app place .*skipped$/.test(l)).map((l) => `could NOT be put on the map: ${l.slice(2)}`) }
    },
    keys: (d) => Object.keys(d),
  },
  {
    name: 'corrections people sent', on: 'CHECKER_APP_CORRECTIONS', live: LIVE_FIXES, told: 'app-corrections-told.json', ask: 'corrections-current', tell: 'corrections-published',
    read(answer, { repo, node }) {
      const changes = answer.changes
      if (!Array.isArray(changes) || changes.some((c) => !Array.isArray(c.rows) && c.rows !== undefined)) return null
      // A note is in the list only when the owner chose to publish it.
      const r = applyList({ repo, node, file: answer, extra: ['--publish-notes', '--was', LIVE_FIXES] })
      if (r.error) return r
      if (r.report.length !== changes.length) return { error: 'the list could not be read: its report does not match it' }
      const ids = [], stuck = []
      changes.forEach((c, n) => {
        const { done, why } = r.report[n]
        for (const row of c.rows || []) (done.includes(row.as) ? ids : stuck).push(done.includes(row.as) ? row.id : { id: row.id, place: c.id, say: `${c.name} (${c.layer}/${c.id}): ${why || 'it changes nothing'}` })
      })
      return { next: r.overrides, ids: ids.sort((a, b) => a - b), stuck, log: [] }
    },
    keys: (d) => Object.entries(d).flatMap(([layer, e]) => Object.keys(e).map((k) => `${layer}/${k}`)),
  },
]

/** Brings what people sent up to the server's lists on the map, one kind after the other. Returns lines for the log. */
export function updateAppPlaces(o) {
  const env = o.env ?? process.env
  if (!env.CHECKER_REVIEW_COMMAND) return []
  return KINDS.filter((k) => env[k.on] === '1').flatMap((k) => updateKind(k, { ...o, env }))
}

function updateKind(kind, { repo, configFile, toolDir, clock = () => new Date(), env, node = process.execPath, publish = env.CHECKER_PUBLISH_COMMAND, send = sendMail }) {
  const config = loadConfig(configFile), p = toolPaths(repo, config, toolDir), live = path.join(repo, kind.live), told = path.join(p.dir, kind.told), log = []
  const mail = (heading, paras) => {
    const r = send({ subject: `Interesting Rocks: ${heading[0].toLowerCase()}${heading.slice(1)}`, heading, paras, small: "This comes automatically from the map's daily update." })
    return r.ok ? 'told the owner' : `the owner could NOT be told: ${r.error}`
  }
  const failed = (why) => [...log, `the ${kind.name} could NOT be updated: ${why}`,
    mail(`${kind.name[0].toUpperCase()}${kind.name.slice(1)} could not be put on the map`, [`${why}.`, 'The map is as it was before, and nothing is lost: it is tried again every day.'])]
  const got = callServer(env, kind.ask)
  let answer
  try { answer = JSON.parse(got.stdout) } catch { /* said below */ }
  const list = got.status === 0 && answer && typeof answer === 'object' ? kind.read(answer, { repo, node, clock }) : null
  if (!list) return failed(`the server did not give its list (${(got.stderr || `exit ${got.status}`).trim().slice(0, 200)})`)
  if (list.error) return failed(list.error)
  const { next, ids } = list
  log.push(...list.log)

  // One that cannot be applied would otherwise wait for ever with nobody knowing. He is told of each once.
  const knownFile = path.join(p.dir, `stuck-${kind.told}`), known = readJson(knownFile, [])
  const fresh = list.stuck.filter((x) => !known.includes(x.id))
  for (const x of list.stuck) log.push(`could NOT be put on the map: ${x.say}`)
  if (fresh.length) {
    const said = mail(`${fresh.length} ${fresh.length === 1 ? 'correction' : 'corrections'} you accepted could not be put on the map`,
      [...fresh.slice(0, 20).map((x) => `${x.say}.`), 'The map keeps what it has. Each needs changing by hand, or its decision undone.'])
    log.push(said)
    if (!/could NOT/.test(said)) writeJson(knownFile, list.stuck.map((x) => x.id))
  } else if (known.length > list.stuck.length) writeJson(knownFile, list.stuck.map((x) => x.id))

  const old = readJson(live, {}), now = kind.keys(next), before = kind.keys(old), gone = before.filter((k) => !now.includes(k))
  if (gone.length > MANY_GONE && gone.length > before.length / 2) return failed(`the server's list has lost ${gone.length} of ${before.length} ${kind.name.split(' ')[0]} at once, which looks like a fault`)
  const tell = () => {
    if (JSON.stringify(readJson(told, [])) === JSON.stringify(ids)) return
    const r = callServer(env, `${kind.tell}${ids.length || kind.live !== LIVE ? '' : ' --none'}`, JSON.stringify({ ids }))
    if (r.status !== 0) { log.push(`the server could NOT be told which ${kind.name} are on the map: ${(r.stderr || `exit ${r.status}`).trim().slice(0, 200)}`); return }
    writeJson(told, ids)
  }
  if (canonicalJson(old) === canonicalJson(next)) { tell(); return log }

  const lock = acquireLock(p.lock, { now: clock() })
  if (!lock.ok) return [...log, `the ${kind.name} wait: a check is running`]
  try {
    const hadLive = fs.existsSync(live), kept = new Map(dataFiles(repo).map((f) => [f, fs.readFileSync(path.join(repo, f))]))
    const wrong = []
    const step = (what, args) => { if (!wrong.length) { const r = run(node, args, repo); if (!r.ok) wrong.push(`${what}: ${lastLine(r.out)}`) } }
    writeJson(live, next)
    step('the map could not be built', ['scripts/build-layers.mjs'])
    if (config.auto?.aliases) step('the old ids could not be worked out', [config.auto.aliases])
    if (config.auto?.appBuild) step("the app's data build refused it", config.auto.appBuild)
    if (!wrong.length && publish) { const r = run('bash', ['-c', publish], repo, env); if (!r.ok) wrong.push(`it could not be published: ${lastLine(r.out)}`) }
    if (wrong.length) {
      for (const f of dataFiles(repo)) if (!kept.has(f)) fs.rmSync(path.join(repo, f))
      for (const [f, bytes] of kept) fs.writeFileSync(path.join(repo, f), bytes)
      if (hadLive) writeJson(live, old); else fs.rmSync(live, { force: true })
      if (config.auto?.aliases) run(node, [config.auto.aliases], repo)
      if (config.auto?.appBuild) run(node, config.auto.appBuild, repo)
      return failed(wrong[0])
    }
    const added = now.filter((k) => !before.includes(k)).length
    log.push(`${kind.name}: ${added} new, ${gone.length} taken off, ${now.length} in all${publish ? '; published' : ''}`)
    tell()
    return log
  } finally { releaseLock(p.lock) }
}
