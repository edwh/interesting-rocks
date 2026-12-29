// Places people add in the app go on the map with the automatic update, and are reviewed afterwards (decisions I-92 and I-94).
//
// The server's list (rocks-server places-current) is every such place that should be on the map now, whether it was published before or
// not, so it replaces the last list whole: a place the owner refused is simply not in it, and a run that fails loses nothing. Only when
// the live site has been read back is the server told what is on it (places-published). The list is kept in
// scripts/layers/app-places.live.json, out of git. If a step fails, the data is put back as it was and the owner is written to:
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
/** A list that loses more than this many places, and over half of them, is taken for a fault and not for refusals. */
const MANY_GONE = 20

/** rocks-server on its host: CHECKER_REVIEW_COMMAND runs it (an ssh command, in the private settings). */
const callServer = (env, args, input) => spawnSync('bash', ['-c', `${env.CHECKER_REVIEW_COMMAND} ${args}`], { input, encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26 })

const run = (cmd, args, cwd, env = process.env) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 27, timeout: 45 * 60000 })
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim() }
}
const lastLine = (s) => s.split('\n').filter(Boolean).at(-1)?.slice(0, 300) || 'no message'

/** Brings the added places on the map up to the server's list. Returns lines for the log. */
export function updateAppPlaces({ repo, configFile, toolDir, clock = () => new Date(), env = process.env, node = process.execPath, publish = env.CHECKER_PUBLISH_COMMAND, send = sendMail }) {
  if (!env.CHECKER_REVIEW_COMMAND || env.CHECKER_APP_PLACES !== '1') return []
  const config = loadConfig(configFile), p = toolPaths(repo, config, toolDir), live = path.join(repo, LIVE), told = path.join(p.dir, 'app-places-told.json'), log = []
  const failed = (why) => {
    const r = send({ subject: "Interesting Rocks: places people added could not be put on the map", heading: "Places people added could not be put on the map", paras: [`${why}.`, 'The map is as it was before, and nothing is lost: it is tried again every day.'], small: "This comes automatically from the map's daily update." })
    return [...log, `the places people added could NOT be updated: ${why}`, ...(r.ok ? ['told the owner'] : [`the owner could NOT be told: ${r.error}`])]
  }
  const got = callServer(env, 'places-current')
  let list
  try { list = JSON.parse(got.stdout).places } catch { /* said below */ }
  if (got.status !== 0 || !Array.isArray(list)) return failed(`the server did not give its list (${(got.stderr || `exit ${got.status}`).trim().slice(0, 200)})`)

  // Each is checked as an export's would be, into an empty file: a bad one is left out and said.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rocks-app-places-'))
  let next
  try {
    fs.writeFileSync(path.join(tmp, 'in.json'), JSON.stringify({ version: 3, exported: clock().toISOString(), changes: [], places: list }))
    fs.writeFileSync(path.join(tmp, 'overrides.json'), '{}')
    const r = run(node, ['scripts/layers/apply-corrections.mjs', path.join(tmp, 'in.json'), '--write', '--overrides', path.join(tmp, 'overrides.json'), '--app-places', path.join(tmp, 'out.json')], repo)
    if (!r.ok) return failed(`the list could not be read: ${lastLine(r.out)}`)
    next = readJson(path.join(tmp, 'out.json'), {})
    for (const l of r.out.split('\n')) if (/^- app place .*skipped$/.test(l)) log.push(`could NOT be put on the map: ${l.slice(2)}`)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }

  const old = readJson(live, {}), ids = Object.keys(next).sort(), gone = Object.keys(old).filter((id) => !(id in next))
  const same = canonicalJson(old) === canonicalJson(next)
  if (gone.length > MANY_GONE && gone.length > Object.keys(old).length / 2) return failed(`the server's list has lost ${gone.length} of ${Object.keys(old).length} places at once, which looks like a fault`)
  const tell = () => {
    if (JSON.stringify(readJson(told, [])) === JSON.stringify(ids)) return
    const r = callServer(env, `places-published${ids.length ? '' : ' --none'}`, JSON.stringify({ ids }))
    if (r.status !== 0) { log.push(`the server could NOT be told which places are on the map: ${(r.stderr || `exit ${r.status}`).trim().slice(0, 200)}`); return }
    writeJson(told, ids)
  }
  if (same) { tell(); return log }

  const lock = acquireLock(p.lock, { now: clock() })
  if (!lock.ok) return [...log, 'the places people added wait: a check is running']
  try {
    const hadLive = fs.existsSync(live), before = new Map(dataFiles(repo).map((f) => [f, fs.readFileSync(path.join(repo, f))]))
    const wrong = []
    const step = (what, args) => { if (!wrong.length) { const r = run(node, args, repo); if (!r.ok) wrong.push(`${what}: ${lastLine(r.out)}`) } }
    writeJson(live, next)
    step('the map could not be built', ['scripts/build-layers.mjs'])
    if (config.auto?.aliases) step('the old ids could not be worked out', [config.auto.aliases])
    if (config.auto?.appBuild) step("the app's data build refused it", config.auto.appBuild)
    if (!wrong.length && publish) { const r = run('bash', ['-c', publish], repo, env); if (!r.ok) wrong.push(`it could not be published: ${lastLine(r.out)}`) }
    if (wrong.length) {
      for (const f of dataFiles(repo)) if (!before.has(f)) fs.rmSync(path.join(repo, f))
      for (const [f, bytes] of before) fs.writeFileSync(path.join(repo, f), bytes)
      if (hadLive) writeJson(live, old); else fs.rmSync(live, { force: true })
      if (config.auto?.aliases) run(node, [config.auto.aliases], repo)
      if (config.auto?.appBuild) run(node, config.auto.appBuild, repo)
      return failed(wrong[0])
    }
    const added = ids.filter((id) => !(id in old)).length
    log.push(`places people added: ${added} new, ${gone.length} taken off, ${ids.length} in all${publish ? '; published' : ''}`)
    tell()
    return log
  } finally { releaseLock(p.lock) }
}
