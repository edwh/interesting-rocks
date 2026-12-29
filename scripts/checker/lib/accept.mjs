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
import { pruneAccepts } from './housekeep.mjs'

const OSM_FILES = ['poi.jsonl', 'poi.meta.json', 'poi.osm.pbf']

export function dataFiles(repo) {
  const dir = path.join(repo, 'data', 'layers')
  return ['data/layers.json', 'scripts/layers/SOURCES.md', ...(fs.existsSync(path.join(repo, 'build', 'ref-homes.json')) ? ['build/ref-homes.json'] : []), ...(fs.existsSync(dir) ? fs.readdirSync(dir).sort().map((f) => `data/layers/${f}`) : [])]
}

export function acceptRun({ repo, configFile, toolDir, run, layers: only, alarms: named = [], clock = () => new Date(), node = process.execPath, sourceDir, onlySources }) {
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
    const sources = [...new Set(chosen.flatMap((l) => info.layerSources[l]))].filter((s) => info.sourcesOk.includes(s) && (!onlySources || onlySources.includes(s))).sort()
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
    const from = sourceDir || path.join(runDir, 'sources') // auto.mjs gives a copy with the waiting places as they were
    for (const s of sources) copyFile(path.join(from, `${s}.json`), path.join(repo, config.workLayers, `${s}.json`))
    if (withOsm) for (const f of OSM_FILES) copyFile(path.join(runDir, 'osm', f), path.join(repo, config.workRaw, 'osm', f))
    const b = spawnSync(node, ['scripts/build-layers.mjs'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 26 })
    if (b.status !== 0) {
      restore(repo, backup, manifest)
      fs.rmSync(backup, { recursive: true, force: true })
      return { ok: false, message: `scripts/build-layers.mjs failed, so everything was put back: ${(b.stderr || '').trim().split('\n').pop()}` }
    }
    // The layers this accept changed: the chosen ones, and every other layer whose built places changed with them
    // (a layer claims places from another, or drops duplicates of another's places). Their alarms must be named too.
    const changed = layersChanged(repo, backup, manifest)
    const others = changed.filter((l) => !chosen.includes(l))
    const affected = [...new Set([...chosen, ...changed])]
    const unnamed = info.alarms.filter((a) => (!a.layers.length || a.layers.some((l) => affected.includes(l))) && !named.includes(a.code)).map((a) => a.code)
    if (unnamed.length) {
      restore(repo, backup, manifest)
      fs.rmSync(backup, { recursive: true, force: true })
      return { ok: false, message: `refused: accepting ${chosen.join(', ')} also changes ${others.join(', ')} (claims and de-duplication between layers), and these alarms on them have not been examined: ${unnamed.join(', ')}. Read the run's report.md, then name each with --alarm CODE, or add those layers to --layers. Nothing was changed.` }
    }
    for (const s of sources) {
      copyFile(path.join(from, `${s}.json`), path.join(p.baseline, `${s}.json`))
      state.sources[s] = { ...(state.sources[s] || {}), workHash: fileHash(path.join(repo, config.workLayers, `${s}.json`)), acceptedFrom: run }
    }
    writeJson(p.state, state)
    // What the accept left, so that undo can tell whether anything changed since.
    const left = {}
    for (const rel of new Set([...manifest.saved, ...manifest.workFiles, ...dataFiles(repo), ...(withOsm ? OSM_FILES.map((f) => path.join(config.workRaw, 'osm', f)) : [])])) left[rel] = fileHash(path.join(repo, rel))
    writeJson(path.join(backup, 'manifest.json'), { ...manifest, layersChanged: changed, left })
    // Each backup holds the data files and the accepted work files: only the newest few are kept.
    const pruned = pruneAccepts({ dir: p.accepts, keep: config.keepAccepts ?? 5, protect: [id] })
    const unhosted = /(\d+) Geograph photos dropped because they are not hosted yet/.exec(b.stdout || '')
    return {
      ok: true, id,
      message: [`accepted ${sources.length} sources from run ${run} (${sources.join(', ')}) and rebuilt the layers.`,
        ...(others.length ? [`Other layers changed with them (claims and de-duplication between layers): ${others.join(', ')}.`] : []),
        ...(withOsm ? ['The OpenStreetMap index the run used was put in scripts/work/raw/osm.'] : []),
        ...(unhosted ? [`${unhosted[1]} Geograph photos are not hosted yet: run node scripts/photos/geograph.mjs, then node scripts/build-layers.mjs again.`] : []),
        'Nothing was committed. Look at git diff --stat data/, run make verify-data, then commit by hand.',
        ...(pruned.length ? [`Older accepts removed (only the newest ${config.keepAccepts ?? 5} can be undone): ${pruned.join(', ')}.`] : []),
        `To go back: node scripts/checker/check.mjs undo ${id}`].join('\n'),
    }
  } finally {
    releaseLock(p.lock)
  }
}

/** The layers whose built files differ between the backup (before the accept) and the repository now. */
function layersChanged(repo, backup, manifest) {
  const files = (root) => {
    const m = readJson(path.join(root, 'data', 'layers.json'), [])
    return Object.fromEntries(m.map((l) => [l.key, { entry: JSON.stringify({ ...l, files: undefined }), files: (l.files || []).map((f) => f.file) }]))
  }
  const before = files(path.join(backup, 'files'))
  const after = files(repo)
  const out = []
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const b = before[key]
    const a = after[key]
    if (!a || !b || a.entry !== b.entry || a.files.join() !== b.files.join()) { out.push(key); continue }
    if (a.files.some((f) => fileHash(path.join(repo, f)) !== fileHash(path.join(backup, 'files', f)))) out.push(key)
  }
  return out.sort()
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

/**
 * Undo the newest accept not yet undone: every file it changed is put back byte for byte. Accepts are undone in
 * reverse order only (an older one's backup of data/ predates the later accepts, so restoring it alone would mix
 * data from different accepts), and only while every file is as the accept left it (a refresh, a rebuild or a commit
 * since would be overwritten without a word).
 */
export function undoAccept({ repo, configFile, toolDir, id, clock = () => new Date() }) {
  const config = loadConfig(configFile)
  const p = toolPaths(repo, config, toolDir)
  const all = fs.existsSync(p.accepts) ? fs.readdirSync(p.accepts).sort() : []
  const manifests = Object.fromEntries(all.map((x) => [x, readJson(path.join(p.accepts, x, 'manifest.json'), {})]))
  const candidates = all.filter((x) => manifests[x].created && !manifests[x].undone).sort((a, b) => {
    const ca = manifests[a].created
    const cb = manifests[b].created
    return ca < cb ? -1 : ca > cb ? 1 : a < b ? -1 : 1
  })
  const newest = candidates[candidates.length - 1]
  if (!newest) return { ok: false, message: 'nothing to undo' }
  if (id && !candidates.includes(id)) return { ok: false, message: `no accept named ${id} that is not undone` }
  if (id && id !== newest) {
    const later = candidates.slice(candidates.indexOf(id) + 1)
    return { ok: false, message: `refused: ${id} is not the newest accept; undo the later ones first, newest first (${later.reverse().join(', ')}), then ${id}` }
  }
  const pick = newest
  const lock = acquireLock(p.lock, { now: clock() })
  if (!lock.ok) return { ok: false, message: 'a check is running; try again when it has finished' }
  try {
    const backup = path.join(p.accepts, pick)
    const manifest = readJson(path.join(backup, 'manifest.json'))
    if (manifest.left) {
      const now = new Set(dataFiles(repo))
      const moved = Object.entries(manifest.left).filter(([rel, h]) => fileHash(path.join(repo, rel)) !== h).map(([rel]) => rel)
      for (const rel of now) if (!(rel in manifest.left)) moved.push(rel)
      if (moved.length) {
        return { ok: false, message: `refused: ${moved.length} files changed since accept ${pick} (${moved.slice(0, 5).join(', ')}${moved.length > 5 ? ', ...' : ''}): a refresh, a rebuild or a commit since? Undo would overwrite them. Put them back as the accept left them (git checkout, or run the build again), or restore by hand from ${path.relative(repo, backup)}/files.` }
      }
    }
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
