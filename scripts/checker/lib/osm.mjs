// The OpenStreetMap extract for a check. Most layers read OSM from an index of the Geofabrik United Kingdom extract
// (scripts/osm/osm_extract.py). The checker keeps its own index in <toolDir>/osm and refreshes it only when
// Geofabrik's published MD5 differs from the one the index was built from. The 2.3 GB extract itself is never
// copied: the shared one in scripts/work/raw/osm is used in place (linked) when it is the current one; otherwise
// the existing fetch-extract.sh downloads it into the checker's folder, the index is built, and the extract is
// deleted at the end of the run, so no second copy is kept.
import fs from 'node:fs'
import path from 'node:path'
import { DAY_MS } from './util.mjs'

const PBF = 'united-kingdom-latest.osm.pbf'
const INDEX_FILES = ['poi.jsonl', 'poi.meta.json', 'poi.osm.pbf']
const NEW = 'index.new'
export const UA = 'goldsworthy-map/1.0 (https://github.com/edwh/goldsworthy-map)'

const readMeta = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'poi.meta.json'), 'utf8')) } catch { return null } }
const md5Of = (text) => (String(text || '').trim().split(/\s+/)[0] || '').toLowerCase()

/**
 * Decide and prepare. deps: { fetchMd5(url) -> text, download(dir) -> {ok, error?}, buildIndex(dir) -> {ok, error?},
 * freeGB() -> number }. Returns { status, note, md5, dataAsOf, indexDir, pbf, downloaded, requests }.
 */
export async function prepareOsm({ cfg, repo, osmDir, state = {}, now, force = false, minFreeGB = 15, deps }) {
  fs.mkdirSync(osmDir, { recursive: true })
  // An extract (or a part of one, or a half-built index) left by a run that was stopped goes first, whatever
  // happens next: there is never a second copy of the 2.3 GB extract.
  unlinkPbf(osmDir)
  fs.rmSync(path.join(osmDir, NEW), { recursive: true, force: true })
  const cached = readMeta(osmDir)
  const shared = path.join(repo, cfg.sharedDir)
  let upstream = null
  let requests = 0
  try { requests++; upstream = md5Of(await deps.fetchMd5(`${cfg.url}.md5`)) } catch (e) { upstream = null }
  const use = (status, note, extra = {}) => ({ status, note, md5: readMeta(osmDir)?.md5 || null, dataAsOf: readMeta(osmDir)?.data_as_of || null,
    indexDir: readMeta(osmDir) ? osmDir : null, pbf: null, downloaded: false, requests, ...extra })
  if (!upstream) {
    return cached ? use('stale', 'Geofabrik could not be asked for the date of its extract; the index of the last check is used')
      : use('failed', 'Geofabrik could not be asked for the date of its extract and there is no earlier index')
  }
  if (cached && cached.md5 === upstream) return use('unchanged', 'Geofabrik has published no newer extract since the last index')
  const age = state.lastIndexed ? (now - new Date(state.lastIndexed)) / DAY_MS : Infinity
  if (cached && !force && age < cfg.intervalDays - 0.5) return use('not due', `a newer extract exists, but the index is only ${Math.floor(age)} days old`)
  // The shared extract, when it is the one Geofabrik publishes now, is used where it is.
  const sharedPbf = path.join(shared, PBF)
  let sharedMd5 = null
  try { sharedMd5 = md5Of(fs.readFileSync(`${sharedPbf}.md5`, 'utf8')) } catch { /* none */ }
  if (fs.existsSync(sharedPbf) && sharedMd5 === upstream) {
    for (const f of [PBF, `${PBF}.md5`]) { fs.rmSync(path.join(osmDir, f), { force: true }); fs.symlinkSync(path.join(shared, f), path.join(osmDir, f)) }
    const b = await rebuild(osmDir, deps)
    if (!b.ok) { unlinkPbf(osmDir); return use(cached ? 'stale' : 'failed', `the index could not be built from the shared extract (${b.error})`) }
    return use('refreshed', 'indexed from the shared extract, used in place', { pbf: path.join(osmDir, PBF), linked: true })
  }
  const free = deps.freeGB()
  if (free < minFreeGB + (cfg.extractGB || 2.5)) {
    return use(cached ? 'stale' : 'failed', `only ${Math.floor(free)} GB free, under the ${minFreeGB} GB the checker leaves plus the extract; the newer extract was not downloaded`)
  }
  const d = await deps.download(osmDir)
  if (!d.ok) { unlinkPbf(osmDir); return use(cached ? 'stale' : 'failed', `the newer extract could not be downloaded (${d.error})`) }
  const b = await rebuild(osmDir, deps)
  if (!b.ok) { unlinkPbf(osmDir); return use(cached ? 'stale' : 'failed', `the index could not be built (${b.error})`) }
  return use('refreshed', 'downloaded the newer extract and built the index', { pbf: path.join(osmDir, PBF), downloaded: true })
}

/**
 * Build the index in a folder of its own beside the current one (the extract linked into it), then move each new
 * file over the old one. scripts/osm/osm_extract.py writes poi.osm.pbf and poi.meta.json in place, and kept runs
 * hold hard links to the index they used, so building straight into the checker's folder would change those runs'
 * copies under them. A failed build leaves the old index whole.
 */
async function rebuild(osmDir, deps) {
  const fresh = path.join(osmDir, NEW)
  fs.rmSync(fresh, { recursive: true, force: true })
  fs.mkdirSync(fresh)
  for (const f of [PBF, `${PBF}.md5`]) if (fs.existsSync(path.join(osmDir, f))) fs.symlinkSync(fs.realpathSync(path.join(osmDir, f)), path.join(fresh, f))
  try {
    const b = await deps.buildIndex(fresh)
    if (b.ok) for (const f of INDEX_FILES) if (fs.existsSync(path.join(fresh, f))) fs.renameSync(path.join(fresh, f), path.join(osmDir, f))
    return b
  } finally {
    fs.rmSync(fresh, { recursive: true, force: true })
  }
}

/** Remove the full extract (or the link to the shared one) from the checker's folder. */
export function unlinkPbf(osmDir) {
  for (const f of [PBF, `${PBF}.md5`, `${PBF}.part`]) fs.rmSync(path.join(osmDir, f), { force: true })
}

/**
 * The full extract for a job that looks elements up by id (sculpture), when this run has none of its own: the shared
 * extract in scripts/work/raw/osm, whatever its age, linked into the copy (never copied). Returns false when there
 * is none, and the job then asks Overpass for its ids, as the script does by itself without an extract.
 */
export function linkSharedExtract(sharedDir, treeOsmDir) {
  const pbf = path.join(sharedDir, PBF)
  if (!fs.existsSync(pbf)) return false
  fs.mkdirSync(treeOsmDir, { recursive: true })
  for (const f of [PBF, `${PBF}.md5`]) {
    const to = path.join(treeOsmDir, f)
    if (fs.existsSync(path.join(sharedDir, f)) && !fs.existsSync(to)) fs.symlinkSync(fs.realpathSync(path.join(sharedDir, f)), to)
  }
  return true
}

/**
 * Put the index into the copy of the repository (hard links: no copy, and the index the run used survives a later
 * rebuild, which writes new files), and the full extract as a link while it exists (for lookups by id).
 */
export function linkIntoTree(osmDir, treeOsmDir, withPbf) {
  fs.mkdirSync(treeOsmDir, { recursive: true })
  for (const f of INDEX_FILES) if (fs.existsSync(path.join(osmDir, f))) fs.linkSync(path.join(osmDir, f), path.join(treeOsmDir, f))
  if (withPbf) for (const f of [PBF, `${PBF}.md5`]) if (fs.existsSync(path.join(osmDir, f))) fs.symlinkSync(fs.realpathSync(path.join(osmDir, f)), path.join(treeOsmDir, f))
}
