// Accepting a check: put a run's already-fetched source files in place of the working ones (keeping the old ones,
// and the data files, so it can be undone), run scripts/build-layers.mjs, and stop. It commits, pushes and
// publishes nothing, and refuses while the run has an alarm that applies and has not been named with --alarm.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { loadConfig } from './config.mjs'
import { toolPaths } from './check-run.mjs'
import { acquireLock, releaseLock } from './lock.mjs'
import { readJson, writeJson, fileHash, copyFile } from './util.mjs'

const OSM_FILES = ['poi.jsonl', 'poi.meta.json', 'poi.osm.pbf']

function dataFiles(repo) {
  const dir = path.join(repo, 'data', 'layers')
  return ['data/layers.json', 'scripts/layers/SOURCES.md', ...(fs.existsSync(dir) ? fs.readdirSync(dir).sort().map((f) => `data/layers/${f}`) : [])]
}

export function acceptRun({ repo, configFile, toolDir, run, layers: only, alarms: named = [], clock = () => new Date(), node = process.execPath }) {
  const config = loadConfig(configFile)
  const p = toolPaths(repo, config, toolDir)
  const runDir = path.join(p.runs, run || '')
  const info = readJson(path.join(runDir, 'run.json'), null)
  if (!run || !info || info.status !== 'complete') return { ok: false, message: `no complete run named ${run}` }
  const lock = acquireLock(p.lock, { now: clock() })
  if (!lock.ok) return { ok: false, message: 'a check is running; try again when it has finished' }
  try {
    const allLayers = Object.keys(info.layerSources)
    const unknown = (only || []).filter((l) => !allLayers.includes(l))
    if (unknown.length) return { ok: false, message: `no such layer: ${unknown.join(', ')}` }
    const chosen = only?.length ? only : allLayers
    // Alarms that apply: those of the chosen layers, and those that name no layer (they apply to every accept).
    const open = info.alarms.filter((a) => (!a.layers.length || a.layers.some((l) => chosen.includes(l))) && !named.includes(a.code)).map((a) => a.code)
    if (open.length) {
      return { ok: false, message: `refused: these alarms have not been examined: ${open.join(', ')}. Read the run's report.md, then name each with --alarm CODE to accept anyway, or accept only other layers with --layers.` }
    }
    const sources = [...new Set(chosen.flatMap((l) => info.layerSources[l]))].filter((s) => info.sourcesOk.includes(s)).sort()
    if (!sources.length) return { ok: false, message: 'nothing was fetched in this run for those layers' }
    const state = readJson(p.state, { sources: {} })
    for (const s of sources) {
      const work = path.join(repo, config.workLayers, `${s}.json`)
      if (fileHash(work) !== (state.sources[s] || {}).workHash) return { ok: false, message: `refused: ${config.workLayers}/${s}.json changed since the checker last read it; run a new check` }
      if (fileHash(path.join(p.baseline, `${s}.json`)) !== info.baselineHashes[s]) return { ok: false, message: `refused: the starting point of ${s} changed since run ${run} (a later accept?); accept a newer run` }
    }
    // Back up everything that will change.
    const id = `${run}-${fs.existsSync(p.accepts) ? fs.readdirSync(p.accepts).filter((x) => x.startsWith(run)).length + 1 : 1}`
    const backup = path.join(p.accepts, id)
    const saved = []
    const save = (rel) => {
      const from = path.join(repo, rel)
      if (fs.existsSync(from)) { copyFile(from, path.join(backup, 'files', rel)); saved.push(rel) }
    }
    for (const s of sources) save(path.join(config.workLayers, `${s}.json`))
    for (const f of dataFiles(repo)) save(f)
    const withOsm = info.osm?.status === 'refreshed' && sources.some((s) => (info.osm.osmJobs || []).includes(s)) && fs.existsSync(path.join(runDir, 'osm', 'poi.jsonl'))
    if (withOsm) for (const f of OSM_FILES) save(path.join(config.workRaw, 'osm', f))
    for (const s of sources) copyFile(path.join(p.baseline, `${s}.json`), path.join(backup, 'baseline', `${s}.json`))
    const manifest = { id, run, created: clock().toISOString(), sources, saved, withOsm, workFiles: sources.map((s) => path.join(config.workLayers, `${s}.json`)), dataBefore: dataFiles(repo), stateBefore: Object.fromEntries(sources.map((s) => [s, state.sources[s] || {}])) }
    writeJson(path.join(backup, 'manifest.json'), manifest)
    // Put the run's files in place and build.
    for (const s of sources) copyFile(path.join(runDir, 'sources', `${s}.json`), path.join(repo, config.workLayers, `${s}.json`))
    if (withOsm) for (const f of OSM_FILES) copyFile(path.join(runDir, 'osm', f), path.join(repo, config.workRaw, 'osm', f))
    const b = spawnSync(node, ['scripts/build-layers.mjs'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 26 })
    if (b.status !== 0) {
      restore(repo, backup, manifest)
      return { ok: false, message: `scripts/build-layers.mjs failed, so everything was put back: ${(b.stderr || '').trim().split('\n').pop()}` }
    }
    for (const s of sources) {
      copyFile(path.join(runDir, 'sources', `${s}.json`), path.join(p.baseline, `${s}.json`))
      state.sources[s] = { ...(state.sources[s] || {}), workHash: fileHash(path.join(repo, config.workLayers, `${s}.json`)), acceptedFrom: run }
    }
    writeJson(p.state, state)
    const unhosted = /(\d+) Geograph photos dropped because they are not hosted yet/.exec(b.stdout || '')
    return {
      ok: true, id,
      message: [`accepted ${sources.length} sources from run ${run} (${sources.join(', ')}) and rebuilt the layers.`,
        ...(withOsm ? ['The OpenStreetMap index the run used was put in scripts/work/raw/osm.'] : []),
        ...(unhosted ? [`${unhosted[1]} Geograph photos are not hosted yet: run node scripts/photos/geograph.mjs, then node scripts/build-layers.mjs again.`] : []),
        'Nothing was committed. Look at git diff --stat data/, run make verify-data, then commit by hand.',
        `To go back: node scripts/checker/check.mjs undo ${id}`].join('\n'),
    }
  } finally {
    releaseLock(p.lock)
  }
}

function restore(repo, backup, manifest) {
  for (const rel of manifest.saved) copyFile(path.join(backup, 'files', rel), path.join(repo, rel))
  // Data files the build made that were not there before go.
  const before = new Set(manifest.dataBefore)
  const dir = path.join(repo, 'data', 'layers')
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (!before.has(`data/layers/${f}`)) fs.rmSync(path.join(dir, f))
  // Work files that did not exist before the accept go too.
  for (const rel of manifest.workFiles || []) if (!manifest.saved.includes(rel) && fs.existsSync(path.join(repo, rel))) fs.rmSync(path.join(repo, rel))
}

/** Undo an accept (the newest not yet undone, or the one named): every file it changed is put back byte for byte. */
export function undoAccept({ repo, configFile, toolDir, id, clock = () => new Date() }) {
  const config = loadConfig(configFile)
  const p = toolPaths(repo, config, toolDir)
  const all = fs.existsSync(p.accepts) ? fs.readdirSync(p.accepts).sort() : []
  const candidates = all.filter((x) => !readJson(path.join(p.accepts, x, 'manifest.json'), {}).undone)
  const pick = id || candidates.slice().sort((a, b) => {
    const ca = readJson(path.join(p.accepts, a, 'manifest.json'), {}).created || ''
    const cb = readJson(path.join(p.accepts, b, 'manifest.json'), {}).created || ''
    return ca < cb ? -1 : ca > cb ? 1 : a < b ? -1 : 1
  }).pop()
  if (!pick || !candidates.includes(pick)) return { ok: false, message: id ? `no accept named ${id} that is not undone` : 'nothing to undo' }
  const lock = acquireLock(p.lock, { now: clock() })
  if (!lock.ok) return { ok: false, message: 'a check is running; try again when it has finished' }
  try {
    const backup = path.join(p.accepts, pick)
    const manifest = readJson(path.join(backup, 'manifest.json'))
    restore(repo, backup, manifest)
    const state = readJson(p.state, { sources: {} })
    for (const s of manifest.sources) {
      copyFile(path.join(backup, 'baseline', `${s}.json`), path.join(p.baseline, `${s}.json`))
      state.sources[s] = manifest.stateBefore[s]
    }
    writeJson(p.state, state)
    writeJson(path.join(backup, 'manifest.json'), { ...manifest, undone: clock().toISOString() })
    return { ok: true, message: `undid ${pick}: the working source files, data/ and SOURCES.md are as they were before it` }
  } finally {
    releaseLock(p.lock)
  }
}
