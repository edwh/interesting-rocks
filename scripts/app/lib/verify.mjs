// `--verify DIR`: re-checks a build output without building (data.md 4.1, rules F-11 to F-15). It reads
// manifest.json, the two gzip files and, when present, raw/. It returns every failure it finds, each with the rule's
// id, so a test can show that a single changed byte is caught.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PointsFile, PointsFormatError } from '../../../core/src/points/points.ts'
import { FOLD_VERSION } from '../../../core/src/text/fold.ts'
import { contentHashOfDb } from './content-hash.mjs'
import { checkGzipHeader, gunzip } from './gzip.mjs'
import { ACCESS, APPLICATION_ID, FORBIDDEN_SCHEMA, PAGE_SIZE, POINTS_FORMAT, SCHEMA_VERSION, TABLE_NAMES } from './schema.mjs'

export const LIMITS = { dbBytes: 100e6, pointsBytes: 5e6, dbGzipBytes: 30e6 }

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

/** @returns {{rule: string, message: string}[]} */
export function verifyOutput(dir) {
  const failures = []
  const bad = (rule, message) => failures.push({ rule, message })
  const root = path.resolve(dir)

  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
  } catch (e) {
    bad('F-14', `manifest.json cannot be read: ${e.message}`)
    return failures
  }

  // ---- F-14: the two downloads ----
  const unzipped = {}
  for (const [what, entry] of [['db', manifest.db], ['points', manifest.points]]) {
    if (!entry || typeof entry.file !== 'string') {
      bad('F-14', `manifest has no ${what} entry`)
      continue
    }
    let gz
    try {
      gz = fs.readFileSync(path.join(root, entry.file))
    } catch (e) {
      bad('F-14', `${entry.file} cannot be read: ${e.message}`)
      continue
    }
    if (gz.length !== entry.gzipBytes) bad('F-14', `${entry.file} is ${gz.length} bytes, the manifest says ${entry.gzipBytes}`)
    if (sha256(gz) !== entry.gzipSha256) bad('F-14', `${entry.file}: gzip sha256 differs from the manifest`)
    const headerProblem = checkGzipHeader(gz)
    if (headerProblem) bad('F-14', `${entry.file}: ${headerProblem}`)
    let raw
    try {
      raw = gunzip(gz)
    } catch (e) {
      bad('F-14', `${entry.file} does not decompress: ${e.message}`)
      continue
    }
    if (raw.length !== entry.bytes) bad('F-14', `${entry.file} unzips to ${raw.length} bytes, the manifest says ${entry.bytes}`)
    if (sha256(raw) !== entry.sha256) bad('F-14', `${entry.file} unzips to a different sha256 than the manifest`)
    unzipped[what] = raw
    const rawName = path.join(root, 'raw', entry.file.replace(/\.gz$/, ''))
    if (fs.existsSync(rawName) && sha256(fs.readFileSync(rawName)) !== entry.sha256) bad('F-14', `raw/${path.basename(rawName)} differs from the unzipped download`)
  }

  // ---- F-15: sizes ----
  if (manifest.db && manifest.db.bytes > LIMITS.dbBytes) bad('F-15', `the database is ${manifest.db.bytes} bytes (at most ${LIMITS.dbBytes})`)
  if (manifest.db && manifest.db.gzipBytes > LIMITS.dbGzipBytes) bad('F-15', `the database download is ${manifest.db.gzipBytes} bytes (at most ${LIMITS.dbGzipBytes})`)
  if (manifest.points && manifest.points.bytes > LIMITS.pointsBytes) bad('F-15', `the points file is ${manifest.points.bytes} bytes (at most ${LIMITS.pointsBytes})`)

  // ---- manifest against the compatibility values ----
  if (manifest.format !== 1) bad('F-14', `manifest format ${manifest.format}`)
  if (manifest.schemaVersion !== SCHEMA_VERSION) bad('F-14', `schemaVersion ${manifest.schemaVersion}`)
  if (manifest.pointsFormat !== POINTS_FORMAT) bad('F-14', `pointsFormat ${manifest.pointsFormat}`)
  if (manifest.foldVersion !== FOLD_VERSION) bad('F-14', `foldVersion ${manifest.foldVersion}`)
  if (typeof manifest.contentHash !== 'string' || manifest.dataVersion !== `${manifest.dataDate}.${manifest.revision}.${String(manifest.contentHash).slice(0, 8)}`) {
    bad('F-14', 'dataVersion is not dataDate.revision.contentHash8')
  }

  if (!unzipped.db) return failures
  checkHeader(unzipped.db, bad)

  // ---- F-11, F-12: the database ----
  // node:sqlite opens files, so the unzipped bytes are written next to raw/ or, failing that, to a temporary folder.
  let dbPath = path.join(root, 'raw', manifest.db.file.replace(/\.gz$/, ''))
  let temp = null
  if (!fs.existsSync(dbPath) || sha256(fs.readFileSync(dbPath)) !== manifest.db.sha256) {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ir-verify-'))
    dbPath = path.join(temp, 'places.db')
    fs.writeFileSync(dbPath, unzipped.db)
  }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    checkDatabase(db, manifest, unzipped.db, bad)
    if (unzipped.points) checkPoints(db, manifest, unzipped.points, bad)
  } catch (e) {
    bad('F-11', `the database cannot be checked: ${e.message}`)
  } finally {
    db?.close()
    if (temp) fs.rmSync(temp, { recursive: true, force: true })
  }
  return failures
}

/** F-12, the file header: page size, rollback journal (not WAL), UTF-8, whole pages. Read from the bytes, before any open. */
function checkHeader(bytes, bad) {
  if (bytes.length < 100 || bytes.subarray(0, 15).toString('latin1') !== 'SQLite format 3') {
    bad('F-12', 'not an SQLite file')
    return
  }
  if (bytes.readUInt16BE(16) !== PAGE_SIZE) bad('F-12', 'the header page size is not 4096')
  if (bytes[18] !== 1 || bytes[19] !== 1) bad('F-12', `the journal bytes are ${bytes[18]},${bytes[19]} (both must be 1: not WAL)`)
  if (bytes.readUInt32BE(56) !== 1) bad('F-12', 'the text encoding is not UTF-8')
  if (bytes.length % PAGE_SIZE !== 0) bad('F-12', 'the file is not a whole number of pages')
}

function checkDatabase(db, manifest, bytes, bad) {
  const one = (sql) => Object.values(db.prepare(sql).get())[0]
  const integrity = db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check)
  if (integrity.length !== 1 || integrity[0] !== 'ok') bad('F-11', `integrity_check: ${integrity.slice(0, 3).join('; ')}`)
  const fk = db.prepare('PRAGMA foreign_key_check').all()
  if (fk.length) bad('F-11', `foreign_key_check reports ${fk.length} problem(s), the first in table ${fk[0].table}`)

  // F-12 schema lint and header
  const master = db.prepare('SELECT type, name, sql FROM sqlite_master').all()
  for (const m of master) {
    if (!['table', 'index'].includes(m.type)) bad('F-12', `sqlite_master holds a ${m.type} (${m.name})`)
    if (m.sql && FORBIDDEN_SCHEMA.test(m.sql)) bad('F-12', `${m.name}: the schema uses a forbidden feature`)
  }
  const names = new Set(master.map((m) => m.name))
  for (const t of TABLE_NAMES) if (!names.has(t)) bad('F-12', `table ${t} is missing`)
  if (one('PRAGMA user_version') !== SCHEMA_VERSION) bad('F-12', `user_version ${one('PRAGMA user_version')}`)
  if (one('PRAGMA application_id') !== APPLICATION_ID) bad('F-12', `application_id ${one('PRAGMA application_id')}`)
  if (one('PRAGMA page_size') !== PAGE_SIZE) bad('F-12', `page_size ${one('PRAGMA page_size')}`)

  // F-11 counts and hash
  const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]))
  const places = one('SELECT COUNT(*) FROM places')
  if (String(places) !== meta.place_count || places !== manifest.counts?.places) bad('F-11', `places: ${places} rows, meta ${meta.place_count}, manifest ${manifest.counts?.places}`)
  for (const L of db.prepare('SELECT idx, key, place_count FROM layers').all()) {
    const real = one(`SELECT COUNT(*) FROM places WHERE layer = ${L.idx}`)
    if (real !== L.place_count) bad('F-11', `layer ${L.key}: place_count ${L.place_count} but ${real} rows`)
  }
  if (one('SELECT COUNT(*) FROM layers') !== manifest.counts?.layers) bad('F-11', 'the layer count differs from the manifest')
  if (one('SELECT COUNT(*) FROM photos') !== manifest.counts?.photoRows) bad('F-11', 'the photo row count differs from the manifest')
  if (one('SELECT COUNT(*) FROM places WHERE photos > 0') !== manifest.counts?.placesWithPhotos) bad('F-11', 'the number of places with photos differs from the manifest')
  if (one('SELECT COUNT(*) FROM places WHERE tier = 1') !== manifest.counts?.tier1) bad('F-11', 'the tier 1 count differs from the manifest')
  if (one('SELECT COUNT(*) FROM id_aliases') !== manifest.counts?.aliases) bad('F-11', 'the alias count differs from the manifest')
  if (one('SELECT COUNT(*) FROM place_search') !== places) bad('F-11', 'place_search does not have one row per place')
  const hash = contentHashOfDb(db)
  if (hash !== meta.content_hash) bad('F-11', 'the content hash recomputed from the file differs from meta.content_hash')
  if (hash !== manifest.contentHash) bad('F-11', 'the content hash recomputed from the file differs from the manifest')
  for (const [k, v] of [
    ['schema_version', manifest.schemaVersion], ['points_format', manifest.pointsFormat], ['fold_version', manifest.foldVersion],
    ['data_version', manifest.dataVersion], ['data_date', manifest.dataDate], ['revision', manifest.revision], ['photo_base', manifest.photoBase],
    ['min_app_version', manifest.minAppVersion], ['access_values', ACCESS.join(',')],
  ]) {
    if (meta[k] !== String(v)) bad('F-11', `meta.${k} is ${JSON.stringify(meta[k])}, expected ${JSON.stringify(String(v))}`)
  }
  // layers[] in the manifest copy the layer table
  const layers = db.prepare('SELECT * FROM layers ORDER BY idx').all()
  if (!Array.isArray(manifest.layers) || manifest.layers.length !== layers.length) bad('F-11', 'manifest.layers has a different length from the layers table')
  else {
    layers.forEach((L, i) => {
      const m = manifest.layers[i]
      if (m.idx !== L.idx || m.key !== L.key || m.name !== L.name || m.family !== L.family || m.color !== L.color || m.count !== L.place_count ||
        m.tier1 !== L.tier1_count || m.fetched !== L.fetched || m.defaultOn !== (L.default_on === 1) || m.licence !== L.licence || m.attribution !== L.attribution) {
        bad('F-11', `manifest.layers[${i}] (${L.key}) differs from the layers table`)
      }
    })
    for (const L of layers) if (!L.licence || !L.attribution) bad('F-11', `layer ${L.key} has no licence or attribution`)
  }
}

function checkPoints(db, manifest, bytes, bad) {
  let file
  try {
    file = PointsFile.parse(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length))
  } catch (e) {
    if (e instanceof PointsFormatError) {
      bad('F-13', `the points file is invalid (${e.code}): ${e.message}`)
      return
    }
    throw e
  }
  const count = db.prepare('SELECT COUNT(*) AS c FROM places').get().c
  if (file.recordCount !== count) bad('F-13', `the points file has ${file.recordCount} records, the database ${count} places`)
  if (manifest.points?.records !== file.recordCount) bad('F-13', 'the manifest points.records differs from the file')
  const hashHex = Buffer.from(file.header.contentHash16).toString('hex')
  if (hashHex !== String(manifest.contentHash).slice(0, 32)) bad('F-13', 'the points header holds a different content hash')
  if (file.header.layerCount !== manifest.counts?.layers) bad('F-13', 'the points header layer count differs')
  const rows = new Map()
  for (const r of db.prepare('SELECT n, lat5, lon5, layer, tier, access, photos, approx FROM places').iterate()) rows.set(r.n, r)
  let problems = 0
  file.forEach((n, lat5, lon5, layer, access, tier, flags) => {
    const r = rows.get(n)
    const approx = (flags & 4) === 0 ? null : (flags & 2) !== 0 ? 1 : 0
    if (!r || r.lat5 !== lat5 || r.lon5 !== lon5 || r.layer !== layer || r.tier !== tier || r.access !== access || (r.photos > 0) !== ((flags & 1) !== 0) || r.approx !== approx) {
      if (problems++ < 3) bad('F-13', `points record for row ${n} does not match the database`)
    }
    rows.delete(n)
  })
  if (rows.size > 0) bad('F-13', `${rows.size} database rows have no points record`)
}
