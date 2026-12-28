// The build itself (data.md 4.2). `build()` returns the manifest and the report; any broken rule throws a
// BuildFailure carrying its id, which the command line turns into exit code 1.
import fs from 'node:fs'
import path from 'node:path'
import { encodePoints } from '../../../core/src/points/points.ts'
import { FOLD_VERSION } from '../../../core/src/text/fold.ts'
import { ORIGIN_LAT5, ORIGIN_LON5, CELL_LAT5, CELL_LON5, STRIDE } from '../../../core/src/geo/cell.ts'
import { contentHashOfRows } from './content-hash.mjs'
import { BuildFailure, fail } from './errors.mjs'
import { gzipDeterministic } from './gzip.mjs'
import { loadRepo } from './load.mjs'
import { ACCESS, DATA_LICENCES, DEFAULT_PHOTO_BASE, LICENCE_NOTICE, MANIFEST_FORMAT, MIN_APP_VERSION, POINTS_FORMAT, SCHEMA_VERSION, SCRIPT_VERSION, SOCIETY_NOTICE, UNDERSCORE_MIN_APP_VERSION } from './schema.mjs'
import { sha256, verifyOutput } from './verify.mjs'
import { writeDb } from './write-db.mjs'

export const PUBLISH_SET = ['manifest.json']

/** Sorts object keys recursively (arrays keep their order) and writes two-space JSON with a trailing newline. */
export function canonicalJson(value) {
  const sort = (v) =>
    Array.isArray(v) ? v.map(sort) : v !== null && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v
  return `${JSON.stringify(sort(value), null, 2)}\n`
}

/**
 * @param {object} o
 * @param {string} o.repo            repository root to read
 * @param {string} o.out             output folder
 * @param {string} [o.photosRoot]    where relative photo paths are checked (default <repo>/data/photos)
 * @param {string} [o.aliasesFile]   default <repo>/scripts/layers/id-aliases.built.json (scripts/layers/aliases.mjs) when it exists, else id-aliases.json
 * @param {string} [o.photoBase]
 * @param {number} [o.revision]      default: <repo>/scripts/app/data-revision.txt, else 0
 * @param {string} [o.baselineFile]  default: <repo>/scripts/app/baseline.json when it exists; baseline-society.json for data with the Milestone Society's records
 * @param {boolean} [o.writeBaseline]
 * @param {boolean} [o.tidyCredits]  make the artist of every photo a plain name (lib/artist.mjs); default true, false for the fixtures
 * @param {string[]} [o.accept]
 * @param {string} [o.bundle]
 * @param {(line: string) => void} [o.log]
 */
export function build(o) {
  const log = o.log ?? (() => {})
  const repo = path.resolve(o.repo)
  const out = path.resolve(o.out)
  const accept = new Set(o.accept ?? [])
  const photoBase = o.photoBase ?? DEFAULT_PHOTO_BASE
  if (!/^https?:\/\/\S+\/$/.test(photoBase)) fail('F-01', `photo base ${photoBase} must be an http(s) address ending in /`)

  const t0 = performance.now()
  const builtAliases = path.join(repo, 'scripts/layers/id-aliases.built.json')
  const aliasesFile = o.aliasesFile ?? (fs.existsSync(builtAliases) ? builtAliases : path.join(repo, 'scripts/layers/id-aliases.json'))
  const loaded = loadRepo({ repo, photosRoot: o.photosRoot, aliasesFile, tidyCredits: o.tidyCredits ?? true })
  const { layers, rows, aliases, dataDate, repairs, warnings } = loaded
  // The Milestone Society's records are not in the public repository: a build that has them is another set of data, with
  // its own baseline, the notice of the Society's copyright, and ids that apps before 0.11.0 do not take.
  const society = rows.some((r) => r.id.startsWith('mss-'))
  const minAppVersion = rows.some((r) => r.id.includes('_')) ? UNDERSCORE_MIN_APP_VERSION : MIN_APP_VERSION
  const licenceNotice = society ? `${LICENCE_NOTICE} ${SOCIETY_NOTICE}` : LICENCE_NOTICE
  const defaultBaseline = path.join(repo, 'scripts/app', society ? 'baseline-society.json' : 'baseline.json')
  log(`read ${rows.length} places in ${layers.length} layers${society ? ", with the Milestone Society's records" : ''}`)

  // ---- revision ----
  let revision = o.revision
  if (revision === undefined) {
    const f = path.join(repo, 'scripts/app/data-revision.txt')
    revision = fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8').trim()) : 0
  }
  if (!Number.isInteger(revision) || revision < 0) fail('F-01', `revision ${revision} must be an integer of 0 or more`)

  // ---- F-16 thresholds ----
  const accepted = []
  const rule = (code, message) => {
    if (accept.has(code)) accepted.push(code)
    else fail('F-16', `${message} (pass --accept ${code} to let it through once)`)
  }
  for (const L of layers) if (L.tier1_count === 0) rule(`no-tier1:${L.key}`, `layer ${L.key} has no tier 1 place`)
  const baselineFile = o.baselineFile ?? defaultBaseline
  let baselineUsed = false
  let baselineVersion = null
  if (fs.existsSync(baselineFile)) {
    baselineUsed = true
    const base = JSON.parse(fs.readFileSync(baselineFile, 'utf8'))
    baselineVersion = typeof base.dataVersion === 'string' ? base.dataVersion : null
    for (const L of layers) {
      const was = base.layers?.[L.key]?.places
      if (typeof was === 'number' && L.place_count < was * 0.8) rule(`shrink:${L.key}`, `layer ${L.key} lost more than 20 percent of its places (${was} to ${L.place_count})`)
    }
    if (typeof base.unstableIds === 'number' && warnings.unstableIds.length > base.unstableIds + 20) {
      rule('unstable-ids', `unstable ids rose from ${base.unstableIds} to ${warnings.unstableIds.length} (more than 20)`)
    }
    if (typeof base.aliases === 'number' && aliases.length < base.aliases * 0.8) {
      rule('aliases', `the data carries ${aliases.length} aliases and the last release ${base.aliases}, so marks on places that changed id would be lost: run scripts/layers/aliases.mjs`)
    }
    if (typeof base.duplicatePairs === 'number' && warnings.duplicatePairs.length > base.duplicatePairs * 1.25) {
      rule('duplicates', `duplicate pairs rose from ${base.duplicatePairs} to ${warnings.duplicatePairs.length} (more than 25 percent)`)
    }
  } else log('no baseline: the threshold rules against the last release were skipped')

  // ---- identity ----
  const contentHash = contentHashOfRows(layers, rows, aliases)
  const dataVersion = `${dataDate}.${revision}.${contentHash.slice(0, 8)}`
  // The same date and revision with other content is not "newer" to any phone (data.md 3 rule 4, 11.2: equal tuples are not
  // newer, whatever the hash), so it would never be offered or installed. The date is the newest `fetched` of the layers; a
  // correction to a curated layer leaves it where it was. The maintainer raises data-revision.txt (or accepts it once).
  const was = baselineVersion === null ? null : /^(\d{4}-\d{2}-\d{2})\.(\d+)\.([0-9a-f]+)$/.exec(baselineVersion)
  if (was !== null && was[1] === dataDate && Number(was[2]) === revision && was[3] !== contentHash.slice(0, 8)) {
    rule('stale-revision', `the content changed (${baselineVersion} to ${dataVersion}) but the date and revision are the same, so no phone would take it: raise scripts/app/data-revision.txt`)
  }
  const dbName = `places-${dataVersion}.db`
  const ptsName = `places-${dataVersion}.pts`

  // ---- write ----
  fs.mkdirSync(path.join(out, 'raw'), { recursive: true })
  for (const dir of [out, path.join(out, 'raw')]) {
    for (const f of fs.readdirSync(dir)) if (/^places-/.test(f) || f === 'manifest.json' || f === 'build-report.json') fs.rmSync(path.join(dir, f), { force: true })
  }
  const photoRowCount = rows.reduce((n, r) => n + r.photos.length, 0)
  const tier1 = rows.filter((r) => r.tier === 1).length
  const withPhotos = rows.filter((r) => r.photos.length > 0).length
  const metaPairs = (sqliteVersion) => [
    ['schema_version', SCHEMA_VERSION], ['points_format', POINTS_FORMAT], ['fold_version', FOLD_VERSION],
    ['grid_origin_lat5', ORIGIN_LAT5], ['grid_origin_lon5', ORIGIN_LON5], ['grid_lat_e5', CELL_LAT5], ['grid_lon_e5', CELL_LON5], ['grid_stride', STRIDE],
    ['access_values', ACCESS.join(',')], ['data_version', dataVersion], ['data_date', dataDate], ['revision', revision], ['content_hash', contentHash],
    ['place_count', rows.length], ['tier1_count', tier1], ['photo_row_count', photoRowCount], ['photo_base', photoBase],
    ['min_app_version', minAppVersion], ['built_with_sqlite', sqliteVersion], ['licence_notice', licenceNotice],
  ]
  const sqliteVersion = writeDb(path.join(out, 'raw', dbName), { layers, rows, aliases }, metaPairs)
  const points = encodePoints(
    rows.map((r) => ({ n: r.n, lat5: r.lat5, lon5: r.lon5, layer: r.layer, access: r.access, tier: r.tier, photo: r.photos.length > 0, approx: r.approx })),
    { layerCount: layers.length, contentHash },
  )
  fs.writeFileSync(path.join(out, 'raw', ptsName), points)
  const dbBytes = fs.readFileSync(path.join(out, 'raw', dbName))
  const dbGz = gzipDeterministic(dbBytes)
  const ptsGz = gzipDeterministic(points)
  fs.writeFileSync(path.join(out, `${dbName}.gz`), dbGz)
  fs.writeFileSync(path.join(out, `${ptsName}.gz`), ptsGz)

  const count = (list) => Object.fromEntries(Object.entries(list).map(([k, v]) => [k, v.length]))
  const manifest = {
    format: MANIFEST_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    pointsFormat: POINTS_FORMAT,
    foldVersion: FOLD_VERSION,
    minAppVersion,
    dataVersion,
    dataDate,
    revision,
    contentHash,
    builtWith: { node: process.versions.node, script: SCRIPT_VERSION, sqlite: sqliteVersion },
    photoBase,
    db: { file: `${dbName}.gz`, bytes: dbBytes.length, sha256: sha256(dbBytes), gzipBytes: dbGz.length, gzipSha256: sha256(dbGz), pageSize: 4096 },
    points: { file: `${ptsName}.gz`, bytes: points.length, sha256: sha256(points), gzipBytes: ptsGz.length, gzipSha256: sha256(ptsGz), records: rows.length },
    counts: { layers: layers.length, places: rows.length, placesWithPhotos: withPhotos, photoRows: photoRowCount, tier1, aliases: aliases.length },
    layers: layers.map((L) => ({
      idx: L.idx, key: L.key, name: L.name, family: L.family, color: L.color, count: L.place_count, tier1: L.tier1_count,
      fetched: L.fetched, defaultOn: L.default_on === 1, licence: L.licence, attribution: L.attribution,
    })),
    dataLicences: DATA_LICENCES,
    repairs: count(repairs),
    warnings: count(warnings),
  }
  fs.writeFileSync(path.join(out, 'manifest.json'), canonicalJson(manifest))

  const report = {
    dataVersion,
    accepted: accepted.sort(),
    baselineUsed,
    repairs,
    warnings,
    notes: ['Ids and names in this file are for the maintainer; it is not published.'],
  }
  const reportFile = o.reportFile ?? path.join(out, 'build-report.json')
  fs.writeFileSync(reportFile, canonicalJson(report))

  // ---- step 7: check the result; a failed check removes the publish set ----
  const problems = verifyOutput(out)
  if (problems.length) {
    for (const f of fs.readdirSync(out)) if (/^places-.*\.gz$/.test(f) || f === 'manifest.json') fs.rmSync(path.join(out, f), { force: true })
    const first = problems[0]
    const err = new BuildFailure(first.rule, `${first.message}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}`)
    err.problems = problems
    throw err
  }

  // ---- bundle ----
  if (o.bundle) {
    const dest = path.resolve(o.bundle)
    fs.mkdirSync(dest, { recursive: true })
    for (const f of fs.readdirSync(dest)) if (/^places-/.test(f) || f === 'manifest.json') fs.rmSync(path.join(dest, f), { force: true })
    for (const f of [`${dbName}.gz`, `${ptsName}.gz`, 'manifest.json']) fs.copyFileSync(path.join(out, f), path.join(dest, f))
  }

  if (o.writeBaseline) {
    const file = baselineFile
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      canonicalJson({
        dataVersion,
        places: rows.length,
        layers: Object.fromEntries(layers.map((L) => [L.key, { places: L.place_count, tier1: L.tier1_count }])),
        unstableIds: warnings.unstableIds.length,
        duplicatePairs: warnings.duplicatePairs.length,
        aliases: aliases.length,
      }),
    )
  }

  const ms = Math.round(performance.now() - t0)
  return { manifest, report, outDir: out, ms, files: { db: path.join(out, 'raw', dbName), points: path.join(out, 'raw', ptsName) } }
}
