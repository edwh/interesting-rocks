// The content hash of data.md 4.4: SHA-256 over UTF-8 lines, each ending in LF, one per layer (by idx), one per place
// (by n) and one per alias (by old_id). It does not depend on SQLite or zlib, so it is the one identity that holds on
// every machine. The same line builders serve the build (from the rows in memory) and the verifier (from the file),
// so a difference between the two shows up as a different hash.
import crypto from 'node:crypto'
import { DETAIL_COLUMNS, LAYER_COLUMNS, PHOTO_COLUMNS } from './schema.mjs'

export const layerLine = (L) => JSON.stringify(LAYER_COLUMNS.map((c) => L[c]))

/** @param place the place's own columns; detail is null or the 13 detail columns; photos is a list of photo rows */
export function placeLine(p, detail, photos) {
  return JSON.stringify([
    p.id, p.layer, p.tier, p.access, p.approx, p.lat5, p.lon5, p.name, p.kind, p.grade, p.place, p.seen,
    DETAIL_COLUMNS.map((c) => (detail ? detail[c] : null)),
    photos.map((x) => PHOTO_COLUMNS.map((c) => x[c])),
  ])
}

export const aliasLine = (a) => JSON.stringify([a.old_id, a.id])

export const hasDetail = (d) => Object.values(d).some((v) => v !== null)

function digest(lines) {
  const h = crypto.createHash('sha256')
  for (const l of lines) h.update(`${l}\n`)
  return h.digest('hex')
}

/** From the rows the loader produced. */
export function contentHashOfRows(layers, rows, aliases) {
  const lines = []
  for (const L of layers) lines.push(layerLine(L))
  for (const r of rows) lines.push(placeLine(r, hasDetail(r.detail) ? r.detail : null, r.photos))
  for (const a of aliases) lines.push(aliasLine(a))
  return digest(lines)
}

/** From an open database (node:sqlite), reading the tables in the order the hash defines. */
export function contentHashOfDb(db) {
  const lines = []
  for (const L of db.prepare('SELECT * FROM layers ORDER BY idx').all()) lines.push(layerLine(L))
  const details = new Map()
  for (const d of db.prepare('SELECT * FROM place_detail ORDER BY n').all()) details.set(d.n, d)
  const photos = new Map()
  for (const p of db.prepare('SELECT * FROM photos ORDER BY n, pos').all()) {
    let list = photos.get(p.n)
    if (!list) photos.set(p.n, (list = []))
    list.push(p)
  }
  for (const p of db.prepare('SELECT * FROM places ORDER BY n').iterate()) lines.push(placeLine(p, details.get(p.n) ?? null, photos.get(p.n) ?? []))
  for (const a of db.prepare('SELECT * FROM id_aliases ORDER BY old_id').all()) lines.push(aliasLine(a))
  return digest(lines)
}
