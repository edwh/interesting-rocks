// Reading and writing the mini repositories of the fixtures (core/fixtures/places/v1 and v2). The writer fixes the
// layout of the files (one record a line, one-space JSON for layers.json) and recomputes each layer's counts, so the
// generators give the same bytes every time.
import fs from 'node:fs'
import path from 'node:path'

export const serialiseRecords = (records) => `[\n${records.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`
export const serialiseLayers = (layers) => `${JSON.stringify(layers, null, 1)}\n`

/** @returns {{layers: object[], records: Map<string, object[]>}} records are keyed `${layerKey}-${tier}` */
export function readFixtureRepo(dir) {
  const layers = JSON.parse(fs.readFileSync(path.join(dir, 'data/layers.json'), 'utf8'))
  const records = new Map()
  for (const L of layers) {
    for (const f of L.files) records.set(`${L.key}-${f.tier}`, JSON.parse(fs.readFileSync(path.join(dir, f.file), 'utf8')))
  }
  return { layers, records }
}

/**
 * The files of a mini repository as a Map of relative path to text: `data/layers.json` and
 * `data/layers/<key>-<tier>.json`. A layer's `files`, `count` and `photos` are recomputed from `records`; a tier with
 * no records has no file.
 */
export function renderFixtureRepo({ layers, records }) {
  const files = new Map()
  const out = layers.map((L) => {
    const entry = { ...L, files: [] }
    let count = 0
    let photos = 0
    for (const tier of [1, 2]) {
      const list = records.get(`${L.key}-${tier}`) ?? []
      if (list.length === 0) continue
      const file = `data/layers/${L.key}-${tier}.json`
      files.set(file, serialiseRecords(list))
      entry.files.push({ tier, file, count: list.length })
      count += list.length
      photos += list.filter((r) => (r.photos ?? []).length > 0).length
    }
    entry.count = count
    entry.photos = photos
    return entry
  })
  files.set('data/layers.json', serialiseLayers(out))
  return files
}

/** Replaces `dir/data` with the rendered files. */
export function writeFixtureRepo(dir, repo) {
  fs.rmSync(path.join(dir, 'data'), { recursive: true, force: true })
  for (const [f, text] of renderFixtureRepo(repo)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), text)
  }
}
