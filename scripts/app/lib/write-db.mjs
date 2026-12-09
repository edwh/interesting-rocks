// Writes the places database (data.md 4.2 step 4). Fixed pragmas, one writer, rows inserted in n order inside one
// transaction, the index after the rows, ANALYZE, meta, VACUUM last. No clock and no random value is involved, so
// the same rows give the same bytes on the same SQLite.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { hasDetail } from './content-hash.mjs'
import { APPLICATION_ID, CREATE_INDEX, CREATE_TABLES, DETAIL_COLUMNS, LAYER_COLUMNS, PAGE_SIZE, PHOTO_COLUMNS, SCHEMA_VERSION } from './schema.mjs'

const placeholders = (n) => Array.from({ length: n }, () => '?').join(',')

/**
 * @param file output path (an existing file is replaced)
 * @param data { layers, rows, aliases }
 * @param meta ordered [key, value] pairs, all text
 * @returns the SQLite version that wrote it
 */
export function writeDb(file, data, meta) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  for (const s of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + s, { force: true })
  const db = new DatabaseSync(file)
  try {
    db.exec(`PRAGMA page_size=${PAGE_SIZE}; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${SCHEMA_VERSION};`)
    for (const sql of CREATE_TABLES) db.exec(sql)
    db.exec('BEGIN')
    const insLayer = db.prepare(`INSERT INTO layers(${LAYER_COLUMNS.join(',')}) VALUES (${placeholders(LAYER_COLUMNS.length)})`)
    for (const L of data.layers) insLayer.run(...LAYER_COLUMNS.map((c) => L[c]))
    const insPlace = db.prepare(
      'INSERT INTO places(n,id,layer,tier,access,approx,photos,lat5,lon5,cell,name,kind,grade,place,seen) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    const insDetail = db.prepare(`INSERT INTO place_detail(n,${DETAIL_COLUMNS.join(',')}) VALUES (?,${placeholders(DETAIL_COLUMNS.length)})`)
    const insPhoto = db.prepare(`INSERT INTO photos(n,${PHOTO_COLUMNS.join(',')}) VALUES (?,${placeholders(PHOTO_COLUMNS.length)})`)
    const insSearch = db.prepare('INSERT INTO place_search(n,q) VALUES (?,?)')
    for (const r of data.rows) insPlace.run(r.n, r.id, r.layer, r.tier, r.access, r.approx, r.photos.length, r.lat5, r.lon5, r.cell, r.name, r.kind, r.grade, r.place, r.seen)
    for (const r of data.rows) if (hasDetail(r.detail)) insDetail.run(r.n, ...DETAIL_COLUMNS.map((c) => r.detail[c]))
    for (const r of data.rows) for (const p of r.photos) insPhoto.run(r.n, ...PHOTO_COLUMNS.map((c) => p[c]))
    for (const r of data.rows) insSearch.run(r.n, r.search)
    const insAlias = db.prepare('INSERT INTO id_aliases(old_id,id) VALUES (?,?)')
    for (const a of data.aliases) insAlias.run(a.old_id, a.id)
    db.exec('COMMIT')
    db.exec(CREATE_INDEX)
    db.exec('ANALYZE')
    const sqliteVersion = db.prepare('SELECT sqlite_version() AS v').get().v
    const insMeta = db.prepare('INSERT INTO meta(key,value) VALUES (?,?)')
    db.exec('BEGIN')
    for (const [k, v] of meta(sqliteVersion)) insMeta.run(k, String(v))
    db.exec('COMMIT')
    db.exec('VACUUM')
    return sqliteVersion
  } finally {
    db.close()
  }
}
