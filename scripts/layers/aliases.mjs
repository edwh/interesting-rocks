#!/usr/bin/env node
// Where a place that has left the data went, for the phones that hold a mark on it: the alias file of the app's data build
// (docs/app/design/data.md section 7, scripts/app/build-app-db.mjs --aliases). Most of it is two changes: where the Milestone
// Society records a stone, its record took the place of Historic England's and OpenStreetMap's, under another id; and the
// layers of 0.10.0 (mills, lighthouses, dovecotes and the rest) took listed places over under their Wikidata ids.
//
//   node scripts/layers/aliases.mjs [--from REF]... [--out FILE]
//   node scripts/layers/aliases.mjs --keep VERSION     keeps the ids of the data/ built here, once it is released
//
// It compares the ids of every release's data (RELEASED below and the kept ones, or --from) with the data/ built in the current
// folder, and
// writes { "old-id": "new-id" } to scripts/layers/id-aliases.built.json with the hand-made ones of id-aliases.json. The
// file is not committed (.gitignore): it names the Society's records, and it can always be made again. Run it after
// scripts/build-layers.mjs, whose build/ref-homes.json says where each source record ended up. Ids it can find no new
// place for are counted and the first few named.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** The commits whose data/ a released app carried, up to 0.10.0. */
export const RELEASED = ['86e5739' /* 0.8.0, 18 layers */, '351d108' /* 0.10.0, 25 layers */]
/**
 * From 0.11.0 a release's data is in no commit (it holds the Society's records), so its ids, names and positions are kept
 * here, out of git, with --keep: one file a release.
 */
export const KEPT = 'scripts/work/raw/released-data'

const NEAR_M = 50 // the layer build drops any copy this close to a Society record
const WIDE_M = 150 // and a listed stone this close to one the Society records as listed; also an OpenStreetMap stone of the same sort

export function metres ([la1, lo1], [la2, lo2]) {
  const rad = (x) => (x * Math.PI) / 180
  const h = Math.sin(rad(la2 - la1) / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(rad(lo2 - lo1) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}

/** Signs that point the way, against stones and posts that count the miles. */
const sort = (r) => (/finger|guide ?post|sign/i.test(`${r.kind ?? ''} ${r.kind ? '' : r.name}`) ? 'sign' : 'stone')
const fromSociety = (r) => r.id.startsWith('mss-')

/** The source record an id was made from (stableId in build-layers.mjs): "listed-nhle-7" -> "nhle 7". */
export function refOf (id, layer) {
  const plain = id.startsWith(`${layer}-`) ? id.slice(layer.length + 1) : id
  let m
  if ((m = /^nhle-(\d+)$/.exec(plain))) return `nhle ${m[1]}`
  if ((m = /^hes-lb(\d+)$/.exec(plain))) return `hes LB${m[1]}`
  if ((m = /^cadw-(\d+)$/.exec(plain))) return `cadw ${m[1]}`
  if ((m = /^wd-q(\d+)$/.exec(plain))) return `wikidata Q${m[1]}`
  if ((m = /^op-(\d+)$/.exec(plain))) return `openplaques ${m[1]}`
  if ((m = /^osm-([nwr])(\d+)$/.exec(plain))) return `osm ${{ n: 'node', w: 'way', r: 'relation' }[m[1]]} ${m[2]}`
  return null
}

/**
 * @param {{id: string, name: string, ll: [number, number], layer: string, kind?: string, grade?: string}[]} old  every released record
 * @param {typeof old} now  the records of the new data
 * @param {Record<string, string>} [homes]  build/ref-homes.json: source record -> the id of the place that has it now
 * @returns {{aliases: Record<string, string>, lost: typeof old}}
 */
export function aliasesFor (old, now, homes = {}) {
  const byId = new Map(now.map((r) => [r.id, r]))
  const cells = new Map()
  const cell = (la, lo) => `${la},${lo}`
  for (const r of now) {
    if (!fromSociety(r)) continue
    const k = cell(Math.floor(r.ll[0] * 200), Math.floor(r.ll[1] * 100))
    cells.set(k, [...(cells.get(k) ?? []), r])
  }
  const aliases = {}
  const lost = []
  const done = new Set()
  for (const o of old) {
    if (done.has(o.id) || byId.has(o.id)) continue
    done.add(o.id)
    // The same source record: the layer's name went in front of its id only while another layer held the plain one.
    const plain = o.id.startsWith(`${o.layer}-`) ? o.id.slice(o.layer.length + 1) : `${o.layer}-${o.id}`
    const same = byId.get(plain)
    if (same && metres(same.ll, o.ll) < NEAR_M) { aliases[o.id] = same.id; continue }
    // The Society's record of the stone: a listed one for a listed stone, then the nearest.
    const listed = o.id.includes('nhle-')
    let best = null
    const [a, b] = [Math.floor(o.ll[0] * 200), Math.floor(o.ll[1] * 100)]
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const s of cells.get(cell(a + i, b + j)) ?? []) {
          if (s.layer !== o.layer) continue
          const d = metres(s.ll, o.ll)
          if (d >= WIDE_M || (d >= NEAR_M && !(listed ? s.grade : sort(s) === sort(o)))) continue
          const rank = [listed && !s.grade ? 1 : 0, d]
          if (best === null || rank[0] < best.rank[0] || (rank[0] === best.rank[0] && rank[1] < best.rank[1])) best = { id: s.id, rank }
        }
      }
    }
    // Or whatever place holds its source record now, in this layer or another.
    const at = homes[refOf(o.id, o.layer)]
    if (best) aliases[o.id] = best.id
    else if (at !== undefined && byId.has(at)) aliases[o.id] = at
    else lost.push(o)
  }
  return { aliases, lost }
}

/** The records of a data/ folder, read with `read(path)`; a record without an id (one, a hand-made layer's) is left out. */
export function recordsOf (read) {
  const layers = JSON.parse(read('data/layers.json'))
  return layers.flatMap((l) => l.files.flatMap((f) => JSON.parse(read(f.file)).filter((r) => r.id).map((r) => ({ id: r.id, name: r.name, ll: r.ll, kind: r.kind, grade: r.grade, layer: l.key }))))
}

const show = (ref) => (file) => {
  const r = spawnSync('git', ['show', `${ref}:${file}`], { encoding: 'utf8', maxBuffer: 1 << 30 })
  if (r.status !== 0) throw new Error(`git show ${ref}:${file}: ${r.stderr.trim()}`)
  return r.stdout
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const all = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))
  if (args[0] === '--keep') {
    if (!/^\d+\.\d+\.\d+$/.test(args[1] ?? '')) throw new Error('--keep needs the version released, such as 0.11.0')
    const records = recordsOf((f) => fs.readFileSync(f, 'utf8'))
    fs.mkdirSync(KEPT, { recursive: true })
    fs.writeFileSync(path.join(KEPT, `${args[1]}.json.gz`), zlib.gzipSync(JSON.stringify(records), { level: 9 }))
    console.log(`kept ${records.length} ids of ${args[1]} in ${KEPT}`)
    process.exit(0)
  }
  const refs = all('--from').length ? all('--from') : RELEASED
  const kept = all('--from').length || !fs.existsSync(KEPT) ? [] : fs.readdirSync(KEPT).filter((f) => f.endsWith('.json.gz')).sort()
  const out = all('--out')[0] ?? 'scripts/layers/id-aliases.built.json'
  const now = recordsOf((f) => fs.readFileSync(f, 'utf8'))
  const homes = 'build/ref-homes.json'
  if (!fs.existsSync(homes)) throw new Error(`${homes} is missing: run node scripts/build-layers.mjs first`)
  const { aliases, lost } = aliasesFor(
    [...refs.flatMap((ref) => recordsOf(show(ref))), ...kept.flatMap((f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(KEPT, f))).toString('utf8')))],
    now,
    JSON.parse(fs.readFileSync(homes, 'utf8')),
  )
  console.log(`compared with the data of ${[...refs, ...kept.map((f) => f.replace('.json.gz', ''))].join(', ')}`)
  // Places added in the app that a source lists by now (build-layers.mjs).
  if (fs.existsSync('build/app-merged.json')) Object.assign(aliases, JSON.parse(fs.readFileSync('build/app-merged.json', 'utf8')))
  const hand = 'scripts/layers/id-aliases.json'
  if (fs.existsSync(hand)) Object.assign(aliases, JSON.parse(fs.readFileSync(hand, 'utf8')))
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(Object.fromEntries(Object.entries(aliases).sort(([x], [y]) => (x < y ? -1 : 1))), null, 0) + '\n')
  const count = (list, by) => Object.entries(list.reduce((n, r) => ({ ...n, [by(r)]: (n[by(r)] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ')
  console.log(`${Object.keys(aliases).length} ids lead to their place's new id; written to ${out}`)
  console.log(lost.length ? `${lost.length} have no new place (${count(lost, (r) => r.layer)}): ${lost.slice(0, 6).map((r) => `${r.id} ${r.name}`).join('; ')}` : 'none is without a new place')
}
