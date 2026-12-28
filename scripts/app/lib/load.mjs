// Reads data/layers.json and data/layers/*.json, checks them against the fail rules of data.md 4.5, repairs what
// the design says to repair, and returns the layer rows and place rows the writer needs. Nothing here touches a
// clock, a locale or the random generator.
import { cleanArtist } from './artist.mjs'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { cellOf } from '../../../core/src/geo/cell.ts'
import { fold } from '../../../core/src/text/fold.ts'
import { fail } from './errors.mjs'
import { ACCESS } from './schema.mjs'

// The photo licences we may reuse (the expression of scripts/build-layers.mjs).
const FREE = /^(CC BY(-SA)? \d\.\d( [a-z]{2})?|CC0( 1\.0)?|Public domain( mark)?|PD-\w+)$/i
const NEEDS_AUTHOR = /^CC BY/i
const ID_SHAPE = /^[a-z0-9][a-z0-9_-]{0,79}$/ // core/src/places/id.ts and the server take no other
const KEY_SHAPE = /^[a-z]+$/
const BARE_DOMAIN = /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i
const URL_SHAPE = /^https?:\/\/\S+$/
const RELATIVE_PHOTO = /^data\/photos\/[A-Za-z0-9_-]+\/\d+\.jpg$/
const PLAIN_GRID = /^[A-Z]{2} \d{5} \d{5}$/
const SEEN_SHAPE = /^\d{4}(-\d{2}(-\d{2})?)?$/
const SEEN_BY_SHAPE = /^(photo|osm (node|way|relation) \d+)$/
const CONTROL = /[\u0000-\u001f\u007f]/
const CONTROL_NOT_LF = /[\u0000-\u0009\u000b-\u001f\u007f]/
const LAYER_STRINGS = ['name', 'icon', 'family', 'color', 'ink', 'description', 'source', 'licence', 'attribution']
const OPTIONAL_STRINGS = [
  ['kind', 'kind'], ['grade', 'grade'], ['place', 'place'], ['seen', 'seen'], ['group', 'group_name'], ['artist', 'artist'],
  ['author', 'author'], ['region', 'region'], ['year', 'year'], ['about', 'about'], ['note', 'note'], ['grid', 'grid'],
  ['wikidata', 'wikidata'], ['src', 'src'], ['seenBy', 'seen_by'],
]
const NEWLINE_OK = new Set(['about', 'note'])
const BOUNDS = { lat: [49.8, 61], lon: [-10.7, 2] }
const MAX_SYNTHESISED = 5

/** JavaScript string comparison; ids are ASCII so this is a bytewise compare. Never localeCompare. */
export const bin = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

const sha1hex = (s) => crypto.createHash('sha1').update(s).digest('hex')

function readJson(file, rule) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    fail(rule, `cannot read ${file}: ${e.message}`)
  }
  try {
    return JSON.parse(text)
  } catch (e) {
    fail(rule, `${file} is not valid JSON: ${e.message}`)
  }
}

const isText = (v) => typeof v === 'string' && v.trim() !== ''

/**
 * @param {{repo: string, photosRoot?: string, aliasesFile?: string|null}} o
 */
export function loadRepo(o) {
  const repo = path.resolve(o.repo)
  const tidyCredits = o.tidyCredits ?? true
  const photosRoot = path.resolve(o.photosRoot ?? path.join(repo, 'data/photos'))
  const repairs = { namesTrimmed: [], idSynthesised: [], urlsGivenScheme: [], urlsDropped: [], emptyToNull: [] }
  const warnings = {
    duplicatePairs: [], unstableIds: [], namesNoLetter: [], seenBefore1900: [], seenAfterDataDate: [], photoDatesBefore1990: [],
    httpLinks: [], gridNotPlain: [], aboutOver1000: [], placesOverFourPhotos: [], irelandPlaces: [],
  }

  // ---- F-01 layers.json ----
  const manifest = readJson(path.join(repo, 'data/layers.json'), 'F-01')
  if (!Array.isArray(manifest) || manifest.length === 0) fail('F-01', 'data/layers.json must be a non-empty array')
  const keys = new Set()
  manifest.forEach((L, i) => {
    if (L === null || typeof L !== 'object') fail('F-01', `layer ${i} is not an object`)
    if (typeof L.key !== 'string' || !KEY_SHAPE.test(L.key)) fail('F-01', `layer ${i}: key must match ^[a-z]+$`)
    if (keys.has(L.key)) fail('F-01', `layer key ${L.key} appears twice`)
    keys.add(L.key)
    for (const f of LAYER_STRINGS) if (!isText(L[f])) fail('F-01', `layer ${L.key}: ${f} must be a non-empty string`)
    if (!Array.isArray(L.files) || L.files.length === 0) fail('F-01', `layer ${L.key}: files must be a non-empty list`)
    if (L.fetched !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(L.fetched)) fail('F-01', `layer ${L.key}: fetched must be YYYY-MM-DD`)
    for (const f of L.files) {
      if (!f || typeof f.file !== 'string' || !Number.isInteger(f.count) || f.count < 0) fail('F-01', `layer ${L.key}: bad file entry`)
      if (f.tier !== 1 && f.tier !== 2) fail('F-05', `layer ${L.key}: file ${f.file} has tier ${f.tier}`)
    }
    if (L.defaultAccess !== undefined && !ACCESS.includes(L.defaultAccess)) fail('F-05', `layer ${L.key}: defaultAccess ${L.defaultAccess}`)
    if (L.urls !== undefined && (L.urls === null || typeof L.urls !== 'object' || Array.isArray(L.urls))) fail('F-01', `layer ${L.key}: urls must be an object`)
    if (L.kinds !== undefined && (L.kinds === null || typeof L.kinds !== 'object' || Array.isArray(L.kinds))) fail('F-01', `layer ${L.key}: kinds must be an object`)
  })
  const fetchedDates = manifest.map((L) => L.fetched).filter(Boolean).sort()
  if (fetchedDates.length === 0) fail('F-01', 'no layer has a fetched date, so there is no data date')
  const dataDate = fetchedDates[fetchedDates.length - 1]

  // ---- F-02 files listed and present ----
  const listed = new Set(manifest.flatMap((L) => L.files.map((f) => path.posix.normalize(f.file))))
  const dir = path.join(repo, 'data/layers')
  const onDisk = new Set(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => `data/layers/${f}`) : [])
  for (const f of listed) if (!onDisk.has(f)) fail('F-02', `${f} is listed in layers.json but missing from data/layers/`)
  for (const f of onDisk) if (!listed.has(f)) fail('F-02', `${f} is in data/layers/ but not listed in layers.json`)

  // ---- records ----
  const rows = []
  const placesWithPhotos = manifest.map(() => 0)
  const emptied = (what) => repairs.emptyToNull.push(what)

  manifest.forEach((L, li) => {
    const defaultAccess = L.defaultAccess ?? 'open'
    let layerTotal = 0
    for (const f of L.files) {
      const records = readJson(path.join(repo, f.file), 'F-02')
      if (!Array.isArray(records)) fail('F-02', `${f.file} must be an array`)
      if (records.length !== f.count) fail('F-02', `${f.file}: layers.json says ${f.count} records, the file has ${records.length}`)
      layerTotal += records.length
      for (const r of records) rows.push(normalise(r, L, li, f, defaultAccess))
    }
    if (L.count !== layerTotal) fail('F-02', `layer ${L.key}: count ${L.count} but its files hold ${layerTotal}`)
  })

  function normalise(r, L, li, file, defaultAccess) {
    const where = `${L.key}/${typeof r?.id === 'string' ? r.id : String(r?.name)}`
    if (r === null || typeof r !== 'object' || Array.isArray(r)) fail('F-03', `${L.key}: a record is not an object`)
    // name
    if (typeof r.name !== 'string') fail('F-03', `${where}: name is missing`)
    const name = r.name.trim()
    if (name !== r.name) repairs.namesTrimmed.push(where)
    if (name === '') fail('F-03', `${where}: name is empty`)
    if (name.length > 400) fail('F-03', `${where}: name is ${name.length} characters (at most 400)`)
    // position
    if (!Array.isArray(r.ll) || r.ll.length !== 2 || !r.ll.every((x) => typeof x === 'number' && Number.isFinite(x))) fail('F-03', `${where}: ll must be two finite numbers`)
    const [lat, lon] = r.ll
    if (lat < BOUNDS.lat[0] || lat > BOUNDS.lat[1] || lon < BOUNDS.lon[0] || lon > BOUNDS.lon[1]) fail('F-03', `${where}: position ${lat},${lon} is outside the data bounds`)
    for (const x of r.ll) if (Math.abs(x * 1e5 - Math.round(x * 1e5)) >= 1e-6) fail('F-03', `${where}: ${x} has more than 5 decimals`)
    const lat5 = Math.round(lat * 1e5)
    const lon5 = Math.round(lon * 1e5)
    // tier and access
    if (r.tier !== undefined && r.tier !== file.tier) fail('F-05', `${where}: tier ${r.tier} differs from its file's tier ${file.tier}`)
    const accessName = r.access ?? defaultAccess
    const access = ACCESS.indexOf(accessName)
    if (access < 0) fail('F-05', `${where}: access ${JSON.stringify(accessName)}`)
    if (r.approx !== undefined && typeof r.approx !== 'boolean') fail('F-03', `${where}: approx must be true or false`)
    const approx = r.approx === undefined ? null : r.approx ? 1 : 0
    // id
    let id = r.id
    if (id === undefined || id === null || id === '') {
      id = `h-${L.key}-${sha1hex(`${L.key}|${name}|${String(lat)},${String(lon)}`).slice(0, 8)}`
      repairs.idSynthesised.push(`${L.key}: ${name} -> ${id}`)
    } else if (typeof id !== 'string') fail('F-04', `${where}: id is not a string`)
    if (!ID_SHAPE.test(id)) fail('F-04', `${where}: id ${JSON.stringify(id)} does not match ^[a-z0-9][a-z0-9_-]{0,79}$`)
    // optional text
    const t = {}
    for (const [from, to] of OPTIONAL_STRINGS) {
      let v = r[from]
      if (v === undefined || v === null) v = null
      else if (typeof v !== 'string') fail('F-03', `${id}: ${from} must be text`)
      else if (v === '') {
        emptied(`${id}.${from}`)
        v = null
      }
      if (v !== null) {
        if (NEWLINE_OK.has(from) ? CONTROL_NOT_LF.test(v) : CONTROL.test(v)) fail('F-09', `${id}: ${from} holds a control character`)
        if (from === 'about' && v.length > 4000) fail('F-09', `${id}: about is ${v.length} characters (at most 4000)`)
      }
      t[to] = v
    }
    if (CONTROL.test(name)) fail('F-09', `${id}: name holds a control character`)
    // count
    let itemCount = null
    if (r.count !== undefined && r.count !== null) {
      if (Number.isInteger(r.count) && r.count >= 1) itemCount = r.count
      else emptied(`${id}.count`)
    }
    // url
    let url = null
    if (r.url !== undefined && r.url !== null && r.url !== '') {
      if (typeof r.url !== 'string') fail('F-03', `${id}: url must be text`)
      url = r.url
      if (!/^https?:\/\//.test(url)) {
        if (BARE_DOMAIN.test(url)) {
          repairs.urlsGivenScheme.push(`${id}: ${url}`)
          url = `https://${url}`
        } else {
          repairs.urlsDropped.push(`${id}: ${url}`)
          url = null
        }
      }
      if (url !== null && (!URL_SHAPE.test(url) || CONTROL.test(url))) fail('F-06', `${id}: url ${JSON.stringify(url)} is not an http(s) address`)
    } else if (r.url === '') emptied(`${id}.url`)
    // seen
    if ((t.seen === null) !== (t.seen_by === null)) fail('F-08', `${id}: seen and seenBy must appear together`)
    if (t.seen !== null && !SEEN_SHAPE.test(t.seen)) fail('F-08', `${id}: seen ${JSON.stringify(t.seen)} is not YYYY, YYYY-MM or YYYY-MM-DD`)
    if (t.seen_by !== null && !SEEN_BY_SHAPE.test(t.seen_by)) fail('F-08', `${id}: seenBy ${JSON.stringify(t.seen_by)}`)
    // photos
    const photosIn = r.photos === undefined ? [] : r.photos
    if (!Array.isArray(photosIn)) fail('F-07', `${id}: photos must be a list`)
    const photos = photosIn.map((p, pos) => photo(p, pos, id))
    if (t.seen_by === 'photo' && !photos.some((p) => p.date === t.seen)) fail('F-08', `${id}: seenBy photo but no photo is dated ${t.seen}`)
    if (photos.length > 0) placesWithPhotos[li]++

    // warnings that need only this record
    if (!/[\p{L}\p{N}]/u.test(name)) warnings.namesNoLetter.push(id)
    if (t.seen !== null && t.seen < '1900') warnings.seenBefore1900.push(id)
    if (t.seen !== null && t.seen > dataDate.slice(0, t.seen.length)) warnings.seenAfterDataDate.push(id)
    if (photos.some((p) => p.date !== null && p.date.slice(0, 4) < '1990')) warnings.photoDatesBefore1990.push(id)
    if (url !== null && url.startsWith('http:')) warnings.httpLinks.push(id)
    if (t.grid !== null && !PLAIN_GRID.test(t.grid)) warnings.gridNotPlain.push(id)
    if (t.about !== null && t.about.length > 1000) warnings.aboutOver1000.push(id)
    if (photos.length > 4) warnings.placesOverFourPhotos.push(id)
    if (lat >= 51.3 && lat <= 55.45 && lon <= -5.8) warnings.irelandPlaces.push(id) // the research's box for the island of Ireland (635 places)

    return {
      id, layer: li, layerKey: L.key, tier: file.tier, access, approx, lat5, lon5, name,
      kind: t.kind, grade: t.grade, place: t.place, seen: t.seen,
      detail: {
        group_name: t.group_name, artist: t.artist, author: t.author, region: t.region, year: t.year, about: t.about, note: t.note,
        url, grid: t.grid, wikidata: t.wikidata, src: t.src, seen_by: t.seen_by, item_count: itemCount,
      },
      photos,
    }
  }

  function photo(p, pos, id) {
    if (p === null || typeof p !== 'object') fail('F-07', `${id}: photo ${pos} is not an object`)
    for (const k of ['src', 'page', 'license', 'artist']) if (!isText(p[k])) fail('F-07', `${id}: photo ${pos} has no ${k}`)
    // A line break inside a photo credit's artist or title is stored as given: 5 real credits have one (data.md 4.5
    // lists LF as allowed only in about and note, so the rule is widened here and the design text should follow).
    for (const k of ['src', 'page', 'license', 'artist', 'title', 'date']) {
      if (p[k] === undefined || p[k] === null) continue
      if (typeof p[k] !== 'string' || (k === 'artist' || k === 'title' ? CONTROL_NOT_LF : CONTROL).test(p[k])) fail('F-09', `${id}: photo ${pos} ${k} is not clean text`)
    }
    const licence = p.license.trim()
    if (!FREE.test(licence)) fail('F-07', `${id}: photo ${pos} licence ${JSON.stringify(p.license)} is not a free licence`)
    if (NEEDS_AUTHOR.test(licence) && /^unknown$/i.test(p.artist.trim())) fail('F-07', `${id}: photo ${pos} is ${licence} with no named author`)
    if (!/^https:\/\//.test(p.page)) fail('F-07', `${id}: photo ${pos} page is not an https address`)
    if (!/^https:\/\//.test(p.src)) {
      if (!RELATIVE_PHOTO.test(p.src)) fail('F-07', `${id}: photo ${pos} src ${JSON.stringify(p.src)} is neither https nor data/photos/<folder>/<digits>.jpg`)
      if (!fs.existsSync(path.join(photosRoot, p.src.slice('data/photos/'.length)))) fail('F-07', `${id}: photo ${pos} file ${p.src} does not exist`)
    }
    let title = p.title ?? null
    let date = p.date ?? null
    if (title === '') {
      emptied(`${id}.photo${pos}.title`)
      title = null
    }
    if (date === '') {
      emptied(`${id}.photo${pos}.date`)
      date = null
    }
    // The credit is the author's name, made tidy once here (lib/artist.mjs), never the upload note Commons gave.
    return { pos, src: p.src, page: p.page, licence: p.license, artist: tidyCredits ? cleanArtist(p.artist, p.page) : p.artist, title, date }
  }

  // ---- F-02 per layer photo totals ----
  manifest.forEach((L, li) => {
    if (L.photos !== placesWithPhotos[li]) fail('F-02', `layer ${L.key}: photos is ${L.photos} but ${placesWithPhotos[li]} places have a photo`)
  })

  // ---- order, numbers, uniqueness (F-04) ----
  rows.sort((a, b) => a.layer - b.layer || bin(a.id, b.id))
  const seenIds = new Set()
  rows.forEach((r, i) => {
    r.n = i + 1
    r.cell = cellOf(r.lat5, r.lon5)
    if (seenIds.has(r.id)) fail('F-04', `id ${r.id} is not unique`)
    seenIds.add(r.id)
  })
  if (repairs.idSynthesised.length > MAX_SYNTHESISED) fail('F-04', `${repairs.idSynthesised.length} ids had to be made up (at most ${MAX_SYNTHESISED})`)

  // ---- warnings that need all rows ----
  for (const r of rows) if (r.id.startsWith(`${r.layerKey}-`)) warnings.unstableIds.push(r.id)
  // exact duplicates: same name and position, inside one layer (groups) or across layers (keys)
  const groups = new Map()
  for (const r of rows) {
    const k = `${r.name.toLowerCase()}\n${r.lat5}\n${r.lon5}`
    let g = groups.get(k)
    if (!g) groups.set(k, (g = []))
    g.push(r)
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue
    const perLayer = new Map()
    for (const r of g) perLayer.set(r.layer, (perLayer.get(r.layer) ?? 0) + 1)
    for (const [layer, c] of perLayer) if (c > 1) warnings.duplicatePairs.push(`${manifest[layer].key}: ${g[0].name} (${g.filter((r) => r.layer === layer).map((r) => r.id).join(', ')})`)
    if (perLayer.size > 1) warnings.duplicatePairs.push(`across layers: ${g[0].name} (${g.map((r) => r.id).join(', ')})`)
  }

  // ---- F-10 aliases ----
  const aliases = []
  if (o.aliasesFile && fs.existsSync(o.aliasesFile)) {
    const a = readJson(o.aliasesFile, 'F-10')
    if (a === null || typeof a !== 'object' || Array.isArray(a)) fail('F-10', 'the alias file must be an object of old id to new id')
    for (const [oldId, newId] of Object.entries(a)) {
      if (typeof newId !== 'string') fail('F-10', `alias ${oldId}: the new id must be text`)
      if (seenIds.has(oldId)) fail('F-10', `alias ${oldId}: the old id still exists in the data`)
      if (!seenIds.has(newId)) fail('F-10', `alias ${oldId}: the new id ${newId} is not in the data`)
      if (Object.prototype.hasOwnProperty.call(a, newId)) fail('F-10', `alias ${oldId} -> ${newId}: the new id is itself an old id (a chain)`)
      aliases.push({ old_id: oldId, id: newId })
    }
    aliases.sort((x, y) => bin(x.old_id, y.old_id))
  }

  // ---- layer rows ----
  const layers = manifest.map((L, idx) => ({
    idx,
    key: L.key,
    name: L.name,
    icon: L.icon,
    family: L.family,
    color: L.color,
    ink: L.ink,
    description: L.description,
    source: L.source,
    licence: L.licence,
    attribution: L.attribution,
    fetched: L.fetched ?? null,
    curated: L.curated ? 1 : 0,
    compact: L.compact ? 1 : 0,
    default_on: L.defaultOn ? 1 : 0,
    default_access: ACCESS.indexOf(L.defaultAccess ?? 'open'),
    place_count: rows.reduce((n, r) => n + (r.layer === idx ? 1 : 0), 0),
    tier1_count: rows.reduce((n, r) => n + (r.layer === idx && r.tier === 1 ? 1 : 0), 0),
    photo_count: placesWithPhotos[idx],
    url_prefixes: L.urls ? JSON.stringify(L.urls) : null,
    kinds: L.kinds ? JSON.stringify(L.kinds) : null,
  }))

  for (const r of rows) r.search = searchText(r)

  return { layers, rows, aliases, dataDate, repairs, warnings }
}

/** place_search.q (data.md 13.2): the folded, non-empty name, place, artist, author, group and kind, joined by LF. */
export function searchText(r) {
  return [r.name, r.place, r.detail.artist, r.detail.author, r.detail.group_name, r.kind]
    .map((v) => (v === null ? '' : fold(v)))
    .filter((v) => v !== '')
    .join('\n')
}
