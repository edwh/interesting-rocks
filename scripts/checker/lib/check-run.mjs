// One check, start to finish: lock, wait for a quieter machine, copy the repository, decide which jobs are due,
// refresh the OpenStreetMap index if needed, run the due fetch commands one at a time in the copy, test each
// source's health, build the layers in the copy, run the app's data build on the result, compare at both levels,
// sort the changes, write the report, keep what accepting needs, tidy up. Nothing outside the checker's folder
// (scripts/work/checker by default) is written, except that the OpenStreetMap extract may be read in place.
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig, plan, isDue } from './config.mjs'
import { acquireLock, releaseLock, updateLock, bootId } from './lock.mjs'
import { stopGroup } from './stop.mjs'
import os from 'node:os'
import { waitForLoad } from './load.mjs'
import { makeTree } from './shadow.mjs'
import { runCommand } from './run-command.mjs'
import { startCountingProxy, countingEnv, readNodeCounts, addCounts } from './requests.mjs'
import { prepareOsm, linkIntoTree, linkSharedExtract, unlinkPbf, UA } from './osm.mjs'
import { probe } from './probe.mjs'
import { sourceHealth, assessSource, assessLayer, crossLayerMoves, overridesIndex, THRESHOLDS, FAIL_MARKERS, candidateQuestion } from './rules.mjs'
import { placeIndex } from './marks.mjs'
import { runAppBuild, appBuildAlarms } from './appbuild.mjs'
import { curatedCandidates } from './curated.mjs'
import { buildReport, renderMarkdown, reportJson } from './report.mjs'
import { toItem, enqueue, judge, claudeRunner } from './judge.mjs'
import { pruneRuns } from './retain.mjs'
import { uncheckedSources, putPublicCopies } from './unchecked.mjs'
import { pruneNotes, pruneJudged } from './housekeep.mjs'
import { recordAttempt } from './alert.mjs'
import { readJson, writeJson, fileHash, copyFile, runName, folderBytes } from './util.mjs'

/** The paths of a checker folder. */
export function toolPaths(repo, config, toolDirOverride) {
  const dir = path.resolve(repo, toolDirOverride || config.toolDir)
  return { dir, runs: path.join(dir, 'runs'), state: path.join(dir, 'state.json'), baseline: path.join(dir, 'baseline'), osm: path.join(dir, 'osm'),
    queue: path.join(dir, 'queue.json'), judged: path.join(dir, 'judged.json'), lock: path.join(dir, 'lock'), notes: path.join(dir, 'notes.log'),
    accepts: path.join(dir, 'accepts'), latest: path.join(dir, 'latest'), latestName: path.join(dir, 'LATEST') }
}

const readRecords = (file) => {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(v) ? v : null
  } catch { return null }
}

/** The layers a build wrote: { key: records }, each record with the tier of its file. */
export function readBuilt(root) {
  const manifest = readJson(path.join(root, 'data', 'layers.json'), [])
  const out = {}
  for (const m of manifest) {
    out[m.key] = []
    for (const f of m.files || []) for (const r of readRecords(path.join(root, f.file)) || []) out[m.key].push({ ...r, tier: r.tier ?? f.tier })
  }
  return out
}

/** Does a build hold the Milestone Society's records? */
const hasSociety = (built) => Object.values(built).some((rs) => rs.some((r) => String(r.id).startsWith('mss-')))

const note = (p, now, text) => { fs.mkdirSync(path.dirname(p.notes), { recursive: true }); fs.appendFileSync(p.notes, `${now.toISOString()} ${text}\n`) }

function globSeeds(rawDir, patterns) {
  const out = []
  for (const pat of patterns) {
    const dir = path.dirname(pat)
    const re = new RegExp('^' + path.basename(pat).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
    const abs = path.join(rawDir, dir)
    if (!fs.existsSync(abs)) continue
    for (const f of fs.readdirSync(abs)) if (re.test(f)) out.push(path.join(dir, f))
  }
  return out
}

function jobEnv(extra) {
  const keep = ['PATH', 'HOME', 'LANG', 'TZ', 'USER', 'LOGNAME', 'TMPDIR']
  const env = {}
  for (const k of keep) if (process.env[k]) env[k] = process.env[k]
  env.LANG ||= 'C.UTF-8'
  env.PYTHONDONTWRITEBYTECODE = '1'
  return { ...env, ...extra }
}

/**
 * Run one check. o: { repo, configFile, toolDir?, force: [names], clock: () => Date, judge: bool, judgeLimit?, loadWait,
 * timer: bool, log: (line) => void }. Returns { status, name?, runDir?, message }.
 */
export async function runCheck(o) {
  const clock = o.clock || (() => new Date())
  const log = o.log || (() => {})
  const config = loadConfig(o.configFile)
  const p = toolPaths(o.repo, config, o.toolDir)
  const started = clock()
  const lock = acquireLock(p.lock, { now: started })
  if (!lock.ok) {
    const msg = `another check is running (process ${lock.holder?.pid}, since ${lock.holder?.started}); this one stops`
    note(p, started, msg)
    return { status: 'locked', message: msg }
  }
  if (lock.staleBecause) {
    note(p, started, `took over the lock of process ${lock.holder?.pid ?? '?'} (since ${lock.holder?.started ?? '?'}): ${lock.staleBecause}`)
    // A fetch the killed run left running (same boot: a process group id from before a restart means nothing) is
    // stopped, so two fetches never hit one service at once.
    const child = lock.holder?.child
    if (child && (!lock.holder.boot || lock.holder.boot === bootId()) && stopGroup(child)) note(p, started, `stopped the fetch (process group ${child}) the earlier run left running`)
  }
  // Runs that never finished: their copies of the repository go (their fetched files stay, for resuming).
  if (fs.existsSync(p.runs)) {
    for (const r of fs.readdirSync(p.runs)) if (!fs.existsSync(path.join(p.runs, r, 'run.json'))) fs.rmSync(path.join(p.runs, r, 'tree'), { recursive: true, force: true })
  }
  // Ctrl-C, a hang-up or a stop: stop the fetch under way (it runs in a process group of its own, which a terminal's
  // Ctrl-C does not reach), remove the copy of the repository, keep the state so far, release the lock, and exit.
  const live = { pid: null, tree: null, state: null }
  const onSignal = (sig) => {
    if (live.pid) stopGroup(live.pid)
    if (live.tree) fs.rmSync(live.tree, { recursive: true, force: true })
    if (live.state) writeJson(p.state, live.state)
    note(p, clock(), `stopped by ${sig}${live.pid ? ` (the fetch under way, process group ${live.pid}, was stopped too)` : ''}`)
    releaseLock(p.lock)
    process.exit(128 + (os.constants.signals[sig] || 1))
  }
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']
  if (o.handleSignals !== false) for (const s of SIGNALS) process.on(s, onSignal)
  const onSpawn = (pid) => { live.pid = pid; updateLock(p.lock, { child: pid }) }
  const done = () => { live.pid = null; updateLock(p.lock, { child: null }) }
  let proxy
  try {
    if (o.loadWait !== false && config.load) {
      const w = await waitForLoad({ ...config.load })
      if (!w.ok) {
        const msg = `gave up for this run: ${w.reason}`
        note(p, clock(), msg)
        return { status: 'busy', message: msg }
      }
    }
    // The run's folder and the copy of the repository.
    let name = runName(started)
    for (let n = 2; fs.existsSync(path.join(p.runs, name)); n++) name = `${runName(started)}-${n}`
    const runDir = path.join(p.runs, name)
    const tree = path.join(runDir, 'tree')
    live.tree = tree
    fs.mkdirSync(runDir, { recursive: true })
    log(`check ${name}: copying the repository`)
    const { head } = makeTree({ repo: o.repo, tree, dataAsIs: !!o.dataAsIs })
    const layers = JSON.parse(fs.readFileSync(path.join(tree, 'scripts', 'layers.config.json'), 'utf8'))
    const pl = plan(config, layers)
    const layerConfigs = Object.fromEntries(layers.map((l) => [l.key, l]))
    const state = readJson(p.state, { jobs: {}, sources: {}, osm: {}, candidates: {} })
    state.jobs ||= {}; state.sources ||= {}; state.osm ||= {}; state.candidates ||= {}
    live.state = state
    // The run's own deadline, under the timer's 12-hour limit: no job starts after it, and a job under way is
    // stopped at it, so that the build, the report and the state are always written.
    const deadline = started.getTime() + (config.deadlineHours ?? 11) * 3600000
    const saveState = () => writeJson(p.state, state)
    const notes = []
    const extraAlarms = []
    if (pl.uncovered.length) {
      extraAlarms.push({ code: 'config:uncovered', level: 'config', layers: [], message: `the checker's settings do not match scripts/layers.config.json: ${pl.uncovered.join('; ')}` })
    }

    // The sources only layers that are not checked read (the writers' layer: its work file holds fields derived from
    // the owner's private inputs). No accepted copy of them is kept, and one an earlier version kept is removed; the
    // build in the copy gets their public fields only.
    const unchecked = uncheckedSources(pl.layerSources, config.notChecked)
    for (const s of Object.keys(unchecked).sort()) {
      const kept = path.join(p.baseline, `${s}.json`)
      if (fs.existsSync(kept)) { fs.rmSync(kept); note(p, started, `removed the accepted copy of ${s}: only layers that are not checked read it (${unchecked[s].join(', ')})`) }
      delete state.sources[s]
    }
    putPublicCopies({ repo: o.repo, tree, workLayers: config.workLayers, unchecked })
    // The starting point of every source: the accepted copy, or the working file when there is none yet or when
    // the working file was changed outside the checker since.
    const allSources = [...new Set(Object.values(pl.layerSources).flat())].filter((s) => !unchecked[s]).sort()
    const workDir = path.join(o.repo, config.workLayers)
    const baselineHashes = {}
    for (const s of allSources) {
      const work = path.join(workDir, `${s}.json`)
      const base = path.join(p.baseline, `${s}.json`)
      const wh = fileHash(work)
      const st = (state.sources[s] ||= {})
      if (wh && (!fs.existsSync(base) || wh !== st.workHash)) {
        copyFile(work, base)
        if (st.workHash) notes.push(`scripts/work/layers/${s}.json changed outside the checker since its last check: taken as the new starting point`)
        st.workHash = wh
      }
      baselineHashes[s] = fileHash(base)
    }
    const baseline = (s) => readRecords(path.join(p.baseline, `${s}.json`)) || []
    const putBaseline = (s) => { const b = path.join(p.baseline, `${s}.json`); if (fs.existsSync(b)) copyFile(b, path.join(tree, config.workLayers, `${s}.json`)) }

    // Counting requests.
    proxy = await startCountingProxy()
    const countFile = path.join(runDir, 'node-counts.jsonl')
    const env = jobEnv(countingEnv(proxy.url, countFile))
    const own = {}
    const count = (url) => { const h = new URL(url).hostname; own[h] = (own[h] || 0) + 1 }
    const getText = async (url) => { count(url); const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text() }
    const getJson = async (url) => JSON.parse(await getText(url))

    // Which jobs are due, and which can say cheaply that nothing changed.
    const force = o.force || []
    const decisions = {}
    const only = o.only || []
    for (const job of pl.jobs) {
      if (only.length && !only.includes(job.name) && !job.writes.some((s) => only.includes(s))) {
        decisions[job.name] = { due: false, reason: 'not chosen with --only' }
        continue
      }
      const d = isDue(job, state.jobs[job.name], started, force, { slackDays: config.slackDays, retryFailedDays: config.retryFailedDays })
      decisions[job.name] = { ...d }
      if (d.due && job.probe && !force.includes('all') && !force.includes(job.name) && !job.writes.some((s) => force.includes(s))) {
        const pr = await probe(job.probe, getJson)
        decisions[job.name].validator = pr.validator
        const last = state.jobs[job.name]
        if (pr.validator && last?.lastOk && last.validator === pr.validator) {
          decisions[job.name] = { due: false, unchanged: true, validator: pr.validator, reason: `unchanged at the source (${pr.validator})` }
        }
      }
    }

    // OpenStreetMap.
    let osm = null
    const treeOsm = path.join(tree, config.workRaw, 'osm')
    if (config.osm) {
      // An extract left by a run that was stopped goes now, whether or not this run reads OpenStreetMap.
      unlinkPbf(p.osm)
      fs.rmSync(path.join(p.osm, 'index.new'), { recursive: true, force: true })
      // The first time, the index the normal pipeline built is the starting point (a copy of the small index files,
      // never of the extract), so an unchanged extract needs no download.
      const sharedOsm = path.join(o.repo, config.osm.sharedDir)
      if (!fs.existsSync(path.join(p.osm, 'poi.meta.json')) && fs.existsSync(path.join(sharedOsm, 'poi.meta.json'))) {
        for (const f of ['poi.jsonl', 'poi.osm.pbf', 'poi.meta.json']) if (fs.existsSync(path.join(sharedOsm, f))) copyFile(path.join(sharedOsm, f), path.join(p.osm, f))
      }
      const wanted = pl.jobs.some((j) => j.osm && decisions[j.name].due)
      if (wanted) {
        log('OpenStreetMap: asking Geofabrik for the date of its extract')
        const runIn = async (cmd, extra, logName) => {
          const r = await runCommand(cmd, { cwd: tree, env: { ...env, ...extra }, timeoutMs: 90 * 60000, logFile: path.join(runDir, 'logs', logName), clock, onSpawn })
          done()
          return r
        }
        fs.mkdirSync(path.join(runDir, 'logs'), { recursive: true })
        osm = await prepareOsm({ cfg: config.osm, repo: o.repo, osmDir: p.osm, state: state.osm, now: started, force: force.includes('osm') || force.includes('all'), minFreeGB: config.minFreeGB,
          deps: {
            fetchMd5: getText,
            download: async (dir) => { const r = await runIn(`bash scripts/osm/fetch-extract.sh "${dir}"`, {}, 'osm-download.log'); return { ok: r.exitCode === 0, error: `exit ${r.exitCode}` } },
            buildIndex: async (dir) => { const r = await runIn('python3 scripts/osm/osm_extract.py build', { OSM_EXTRACT_DIR: dir }, 'osm-index.log'); return { ok: r.exitCode === 0, error: `exit ${r.exitCode}` } },
            freeGB: () => { const s = fs.statfsSync(o.repo); return (s.bavail * s.bsize) / 2 ** 30 },
          } })
        if (osm.status === 'refreshed') { state.osm.lastIndexed = started.toISOString(); saveState() }
        log(`OpenStreetMap: ${osm.status}: ${osm.note}`)
      } else {
        const meta = readJson(path.join(p.osm, 'poi.meta.json'), null)
        osm = { status: 'not needed', note: 'no job that reads OpenStreetMap was due', md5: meta?.md5 || null, dataAsOf: meta?.data_as_of || null, indexDir: meta ? p.osm : null, pbf: null }
      }
      if (osm.indexDir) linkIntoTree(p.osm, treeOsm, !!osm.pbf)
      else if (osm.status === 'failed') extraAlarms.push({ code: 'failed:osm-extract', level: 'source', layers: [], message: `no OpenStreetMap index: ${osm.note}; the sources that read OpenStreetMap are not checked` })
    }
    for (const seed of config.buildSeeds || []) {
      const from = path.join(o.repo, config.workRaw, seed)
      if (fs.existsSync(from)) copyFile(from, path.join(tree, config.workRaw, seed))
    }

    // The fetch jobs, one at a time.
    const produced = new Set()
    const sourceResults = {}
    const jobsDone = []
    fs.mkdirSync(path.join(runDir, 'logs'), { recursive: true })
    const pendingFile = (s) => { const pd = state.sources[s]?.pending; return pd && path.join(p.dir, pd.file) }
    for (const job of pl.jobs) {
      const d = decisions[job.name]
      if (!d.due) {
        // A job a run that was stopped had already fetched, against the same starting point: its result is used,
        // not fetched again.
        const resumable = job.writes.every((s) => { const f = pendingFile(s); return f && fs.existsSync(f) && state.sources[s].pending.baselineHash === baselineHashes[s] })
        if (resumable && !d.unchanged) {
          for (const s of job.writes) {
            const pd = state.sources[s].pending
            const recs = readRecords(pendingFile(s))
            if (path.resolve(pendingFile(s)) !== path.join(runDir, 'sources', `${s}.json`)) copyFile(pendingFile(s), path.join(runDir, 'sources', `${s}.json`))
            copyFile(pendingFile(s), path.join(tree, config.workLayers, `${s}.json`))
            produced.add(s)
            sourceResults[s] = { status: 'checked', health: pd.health || { ok: true }, after: recs, validator: pd.validator, resumedFrom: pd.run }
          }
          notes.push(`${job.name}: the result fetched by run ${state.sources[job.writes[0]].pending.run}, which was stopped before its report, is used`)
          jobsDone.push({ name: job.name, status: `checked (fetched by run ${state.sources[job.writes[0]].pending.run})` })
          continue
        }
        for (const s of job.writes) sourceResults[s] = { status: d.unchanged ? 'unchanged at source' : 'not due', reason: d.reason, validator: d.validator }
        continue
      }
      if (clock().getTime() >= deadline) {
        for (const s of job.writes) sourceResults[s] = { status: 'not checked', reason: `the run reached its limit of ${config.deadlineHours ?? 11} hours; due again at the next run` }
        jobsDone.push({ name: job.name, status: 'not run (time limit of the run)' })
        continue
      }
      if (job.osm && config.osm && !osm?.indexDir) {
        for (const s of job.writes) sourceResults[s] = { status: 'not checked', reason: 'no OpenStreetMap index' }
        jobsDone.push({ name: job.name, status: 'not run (no OpenStreetMap index)' })
        continue
      }
      for (const s of job.reads || []) if (!produced.has(s)) putBaseline(s)
      for (const seed of globSeeds(path.join(o.repo, config.workRaw), job.seedRaw || [])) copyFile(path.join(o.repo, config.workRaw, seed), path.join(tree, config.workRaw, seed))
      // A job that looks OpenStreetMap elements up by id needs the full extract: this run's, else the shared one
      // (any age), else it asks Overpass, as its script does by itself when there is no extract.
      let extra = {}
      if (job.needsFullExtract && config.osm && !osm?.pbf) {
        if (linkSharedExtract(path.join(o.repo, config.osm.sharedDir), treeOsm)) notes.push(`${job.name}: OpenStreetMap elements looked up by id in the shared extract in ${config.osm.sharedDir}, as this run did not download one`)
        else { extra = { OSM_SOURCE: 'overpass' }; notes.push(`${job.name}: OpenStreetMap elements looked up by id through Overpass: there is no full extract on this machine`) }
      }
      const logFile = path.join(runDir, 'logs', `${job.name}.log`)
      log(`fetch ${job.name}: ${job.commands.join(' ; ')}`)
      let res = { exitCode: 0, timedOut: false, seconds: 0 }
      let cutByDeadline = false
      for (const c of job.commands) {
        const own = (job.timeoutMinutes || config.jobTimeoutMinutes) * 60000
        const left = deadline - clock().getTime()
        const r = await runCommand(c, { cwd: tree, env: { ...env, ...extra }, timeoutMs: Math.max(1000, Math.min(own, left)), logFile, clock, onSpawn })
        done()
        cutByDeadline = r.timedOut && left < own
        res = { exitCode: r.exitCode, timedOut: r.timedOut, seconds: res.seconds + r.seconds }
        if (r.exitCode !== 0) break
      }
      if (cutByDeadline) {
        // Stopped by the run's deadline, not by its own limit: not a failure of the source; due again next time.
        for (const s of job.writes) { sourceResults[s] = { status: 'not checked', reason: `stopped at the run's limit of ${config.deadlineHours ?? 11} hours; due again at the next run` }; fs.rmSync(path.join(tree, config.workLayers, `${s}.json`), { force: true }) }
        jobsDone.push({ name: job.name, status: 'stopped (time limit of the run)', seconds: res.seconds })
        log(`fetch ${job.name}: stopped at the run's time limit`)
        continue
      }
      const logText = fs.readFileSync(logFile, 'utf8')
      let allOk = true
      for (const s of job.writes) {
        const file = path.join(tree, config.workLayers, `${s}.json`)
        const recs = readRecords(file)
        const h = sourceHealth({ exitCode: res.exitCode, timedOut: res.timedOut, timeoutMinutes: job.timeoutMinutes || config.jobTimeoutMinutes, log: logText,
          outputOk: !!recs, before: baseline(s).length, after: recs?.length }, THRESHOLDS, FAIL_MARKERS)
        if (h.ok) {
          copyFile(file, path.join(runDir, 'sources', `${s}.json`))
          produced.add(s)
          sourceResults[s] = { status: 'checked', health: h, after: recs, validator: d.validator }
          // Kept for a run that has to resume this one; cleared when a report has used it.
          state.sources[s].pending = { run: name, file: path.relative(p.dir, path.join(runDir, 'sources', `${s}.json`)), baselineHash: baselineHashes[s], health: h, validator: d.validator }
        } else {
          allOk = false
          delete state.sources[s].pending
          if (fs.existsSync(file)) { copyFile(file, path.join(runDir, 'failed', `${s}.json`)); fs.rmSync(file) }
          putBaseline(s)
          sourceResults[s] = { status: 'failed', health: h, reason: h.reason }
        }
      }
      state.jobs[job.name] = { ...recordAttempt(state.jobs[job.name], { ok: allOk, at: started, reason: job.writes.map((s) => sourceResults[s].reason).filter(Boolean).join('; ') }),
        validator: allOk ? d.validator : state.jobs[job.name]?.validator }
      saveState() // after every job, so a run stopped later does not fetch this again
      jobsDone.push({ name: job.name, status: allOk ? 'checked' : 'failed', seconds: res.seconds })
      log(`fetch ${job.name}: ${allOk ? 'ok' : 'FAILED'} in ${res.seconds} s`)
    }
    // Every source not fetched now goes into the copy from its accepted copy, so the build sees a whole map.
    for (const s of allSources) if (!produced.has(s)) putBaseline(s)

    // Build the layers in the copy, as the pipeline does, and compare with the committed data.
    const committed = readBuilt(tree)
    log('building the layers in the copy')
    const b = await runCommand('node scripts/build-layers.mjs', { cwd: tree, env: jobEnv({}), timeoutMs: 30 * 60000, logFile: path.join(runDir, 'logs', 'build-layers.log'), clock })
    const built = b.exitCode === 0 ? readBuilt(tree) : null
    if (!built) extraAlarms.push({ code: 'build:failed', level: 'build', layers: [], message: `scripts/build-layers.mjs failed on the dry-run data (exit ${b.exitCode}); see logs/build-layers.log` })

    // The app's data build on the result.
    let appBuild = null
    if (built && config.appBuild) {
      log("running the app's data build on the result")
      appBuild = runAppBuild({ script: path.resolve(o.repo, config.appBuild.script), tree, out: path.join(runDir, 'app'), baseline: path.resolve(o.repo, (hasSociety(built) && config.appBuild.baselineWithSociety) || config.appBuild.baseline), maxRounds: config.appBuild.maxRounds })
      extraAlarms.push(...appBuildAlarms(appBuild))
    }

    // Level 1: each source against its accepted copy.
    const overrides = overridesIndex(readJson(path.join(tree, 'scripts', 'layers', 'overrides.json'), {}))
    const aliases = { ...readJson(path.join(tree, 'scripts', 'layers', 'id-aliases.built.json'), {}), ...readJson(path.join(tree, 'scripts', 'layers', 'id-aliases.json'), {}) }
    const sources = []
    for (const job of pl.jobs) {
      for (const s of job.writes) {
        const r = sourceResults[s]
        const base = { name: s, job: job.name, layers: pl.sourceLayers.get(s) || [] }
        if (r.status === 'checked') {
          sources.push({ ...base, ...assessSource({ ...base, curated: job.curated, health: r.health, before: baseline(s), after: r.after, overrides, layerConfigs }), validator: r.validator })
        } else if (r.status === 'failed') {
          sources.push({ ...base, ...assessSource({ ...base, health: r.health, before: baseline(s) }) })
        } else {
          sources.push({ ...base, status: r.status, reason: r.reason, validator: r.validator, counts: { before: baseline(s).length }, findings: [], quiet: {},
            alarms: [] })
        }
      }
    }
    const status = Object.fromEntries(sources.map((s) => [s.name, s.status]))

    // Level 2: each layer as the map would show it.
    const layerResults = []
    const notChecked = Object.entries(config.notChecked).map(([layer, reason]) => ({ layer, reason }))
    // Marks are looked for among every place of the built map, as a phone does.
    const markIndex = built ? placeIndex(Object.values(built).flat()) : null
    for (const L of layers) {
      const srcs = pl.layerSources[L.key] || []
      const bad = srcs.filter((s) => status[s] === 'failed' || status[s] === 'not checked')
      const row = { key: L.key, name: L.name }
      if (!built) { layerResults.push({ ...row, status: 'not checked', reason: 'the dry-run build failed', counts: {}, findings: [], alarms: [], aliasCandidates: [] }); continue }
      if (bad.length) { layerResults.push({ ...row, status: 'not checked', reason: bad.map((s) => `source ${s} ${status[s] === 'failed' ? 'failed' : 'was not checked'}`).join(', '), counts: {}, findings: [], alarms: [], aliasCandidates: [] }); continue }
      const fetched = srcs.filter((s) => status[s] === 'checked' || status[s] === 'unchanged at source')
      const st = config.notChecked[L.key] ? 'not checked' : !srcs.length ? 'no sources' : fetched.length === srcs.length ? 'checked' : fetched.length ? 'partly checked' : 'not due'
      const a = assessLayer({ key: L.key, layer: L, before: committed[L.key] || [], after: built[L.key] || [], aliases, curated: !!L.curated, markIndex })
      layerResults.push({ ...row, status: st, reason: config.notChecked[L.key], ...a })
    }
    crossLayerMoves(layerResults)

    // Candidates for the hand-curated layers, and the queue for the AI step.
    const candidates = built ? curatedCandidates(built, layers, config.curatedArtists || {}).map((c) => ({ ...c, isNew: !state.candidates[`${c.layer}/${c.id}`] })) : []
    const items = []
    for (const l of layerResults) for (const f of l.findings) if (f.judge && f.judge.case !== 'override') items.push(toItem(f, name, layerConfigs[l.key]))
    for (const s of sources) for (const f of s.findings) if (f.judge?.case === 'override') items.push(toItem({ ...f, layer: f.override.layer }, name, layerConfigs[f.override.layer]))
    // Every candidate, new or not: one already judged is skipped by its key, and one still queued stays queued.
    for (const c of candidates) {
      items.push(toItem({ kind: 'candidate', layer: c.layer, after: { id: c.id, name: c.name, artist: c.artist, ll: c.ll, from: c.from }, reasons: [`credited to an artist of ${c.layer}`],
        judge: { case: 'candidate', question: candidateQuestion(layerConfigs[c.layer]) } }, name, layerConfigs[c.layer]))
    }
    for (const c of candidates) state.candidates[`${c.layer}/${c.id}`] ||= name
    const queue = enqueue(readJson(p.queue, { items: {} }), items, readJson(p.judged, {}),
      { reach: { layers: new Set(built ? layerResults.filter((l) => l.status === 'checked' || l.status === 'partly checked').map((l) => l.key) : []), candidates: !!built, sources: new Set(sources.filter((s) => s.status === 'checked').map((s) => s.name)) }, maxQueue: config.judge?.maxQueue ?? 200 })
    writeJson(p.queue, queue)

    // Keep what accepting needs, then remove the copy.
    fs.mkdirSync(path.join(runDir, 'build'), { recursive: true })
    if (built) {
      fs.renameSync(path.join(tree, 'data', 'layers.json'), path.join(runDir, 'build', 'layers.json'))
      fs.renameSync(path.join(tree, 'data', 'layers'), path.join(runDir, 'build', 'layers'))
    }
    if (osm?.indexDir && fs.existsSync(treeOsm)) {
      fs.mkdirSync(path.join(runDir, 'osm'), { recursive: true })
      for (const f of ['poi.jsonl', 'poi.meta.json', 'poi.osm.pbf']) if (fs.existsSync(path.join(treeOsm, f))) fs.linkSync(path.join(treeOsm, f), path.join(runDir, 'osm', f))
    }
    fs.rmSync(tree, { recursive: true, force: true })
    if (osm?.pbf) unlinkPbf(p.osm)
    await proxy.close()
    const requests = addCounts(proxy.counts(), readNodeCounts(countFile), own)
    proxy = null

    const finished = clock()
    const reportInput = {
      name, sources, layers: layerResults, notChecked, judgement: items, appBuild, candidates, alarms: extraAlarms,
      osm: osm && { status: osm.status, note: osm.note, dataAsOf: osm.dataAsOf, md5: osm.md5 },
      run: { started: started.toISOString(), finished: finished.toISOString(), jobs: jobsDone, requests, notes },
    }
    const report = buildReport(reportInput)
    fs.writeFileSync(path.join(runDir, 'report.json'), reportJson(report))
    fs.writeFileSync(path.join(runDir, 'report.md'), renderMarkdown(report, {}))
    writeJson(path.join(runDir, 'run.json'), {
      name, status: 'complete', head, started: started.toISOString(), finished: finished.toISOString(),
      sourcesOk: [...produced].sort(), baselineHashes, layerSources: pl.layerSources,
      osm: osm && { status: osm.status, md5: osm.md5, osmJobs: pl.jobs.filter((j) => j.osm).flatMap((j) => j.writes) },
      alarms: report.findings.alarms.map((a) => ({ code: a.code, layers: a.layers || [] })),
    })
    // The pointer to the latest run.
    // A run that only tried failed sources again leaves it at the weekly run, whose report covers every source.
    if (!o.retry) {
      fs.writeFileSync(p.latestName, name + '\n')
      fs.rmSync(p.latest, { force: true })
      fs.symlinkSync(path.join('runs', name), p.latest)
    }
    // A report has used every fetched file now: nothing is left to resume.
    for (const s of Object.keys(state.sources)) delete state.sources[s].pending
    // Did the run do its job? Not when the dry-run build failed, or when jobs were due and none of them was checked.
    const due = jobsDone.filter((j) => !/^not run \(time limit/.test(j.status))
    const failure = !built ? 'the dry-run build failed'
      : due.length && !due.some((j) => j.status.startsWith('checked')) ? `no source was checked (${due.map((j) => `${j.name}: ${j.status}`).join('; ')})` : null
    state[o.retry ? 'lastRetry' : 'lastRun'] = { name, finished: finished.toISOString(), alarms: report.findings.alarms.length, ...(failure ? { failure } : {}) }
    writeJson(p.state, state)
    live.tree = null
    const removed = pruneRuns({ runsDir: p.runs, keep: config.keepRuns, maxBytes: config.maxDiskGB * 2 ** 30 - folderBytes(p.osm), protect: [name] })
    if (removed.length) note(p, finished, `removed old runs: ${removed.join(', ')}`)
    // The notes log and the AI step's verdicts keep a year (keepDays).
    pruneNotes(p.notes, finished, config.keepDays ?? 365)
    pruneJudged(p.judged, finished, config.keepDays ?? 365)
    log(`check ${name} done: ${report.findings.alarms.length} alarms; report at ${path.relative(o.repo, path.join(runDir, 'report.md'))}`)

    if (o.judge) {
      const r = await runJudge({ repo: o.repo, configFile: o.configFile, toolDir: o.toolDir, run: name, clock, limit: o.judgeLimit, haveLock: true })
      log(`judgement: ${r.message}`)
    }
    const alarmCodes = report.findings.alarms.map((a) => a.code)
    return { status: failure ? 'failed' : 'complete', name, runDir, alarms: alarmCodes, failure,
      message: failure ? `check ${name} failed: ${failure}; report at ${path.relative(o.repo, path.join(runDir, 'report.md'))}` : `check ${name} complete` }
  } finally {
    for (const s of SIGNALS) process.off(s, onSignal)
    if (proxy) await proxy.close()
    releaseLock(p.lock)
  }
}

/** The AI step on the queue; its verdicts go into the named run's report beside the rules' findings. */
export async function runJudge({ repo, configFile, toolDir, run, clock = () => new Date(), limit, calls, haveLock = false }) {
  const config = loadConfig(configFile)
  const p = toolPaths(repo, config, toolDir)
  const name = run || (fs.existsSync(p.latestName) ? fs.readFileSync(p.latestName, 'utf8').trim() : null)
  if (!name || !fs.existsSync(path.join(p.runs, name, 'report.json'))) return { ok: false, message: 'no such run' }
  const lock = haveLock ? { ok: true } : acquireLock(p.lock, { now: clock() })
  if (!lock.ok) return { ok: false, message: 'another check is running' }
  try {
    const j = config.judge || {}
    const limits = { maxItems: limit ?? j.maxItems ?? 60, maxCalls: calls ?? j.maxCalls ?? 3 }
    const runner = claudeRunner({ command: j.command || 'claude', prefixArgs: j.prefixArgs || [], model: j.model || 'sonnet', timeoutMs: (j.timeoutSeconds || 300) * 1000, maxBudgetUsd: j.maxBudgetUsd ?? 1 })
    const queue = readJson(p.queue, { items: {} })
    const judged = readJson(p.judged, {})
    const r = await judge({ queue, judged, runner, limits, now: clock() })
    writeJson(p.queue, r.queue)
    writeJson(p.judged, { ...judged, ...r.verdicts })
    const all = { ...judged, ...r.verdicts }
    const file = path.join(p.runs, name, 'report.json')
    const report = JSON.parse(fs.readFileSync(file, 'utf8'))
    report.judgements = Object.fromEntries(report.findings.judgement.filter((it) => all[it.key]).map((it) => [it.key, all[it.key]]))
    report.run.judge = { calls: (report.run.judge?.calls || 0) + r.calls, notes: [...(report.run.judge?.notes || []), ...r.notes] }
    fs.writeFileSync(file, reportJson(report))
    fs.writeFileSync(path.join(p.runs, name, 'report.md'), renderMarkdown(report, report.judgements))
    const message = `${Object.keys(r.verdicts).length} verdicts in ${r.calls} calls; ${Object.keys(r.queue.items).length} items queued${r.notes.length ? '; ' + r.notes.join('; ') : ''}`
    return { ok: true, message }
  } finally {
    if (!haveLock) releaseLock(p.lock)
  }
}
