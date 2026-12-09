// The layers the checker does not check (checker.config.json "notChecked"), and what the build in the copy reads for
// them. The writers layer's work file holds fields derived from the owner's private inputs (a count of the books he
// owns by each writer) that the build never publishes; the checker must not copy or keep them. So it keeps no
// accepted copy of such a layer's sources, and the build in the copy is given the working file with only the fields
// the published data already carries (any record field not in data/layers/<key>-*.json is left out).
import fs from 'node:fs'
import path from 'node:path'

/** The sources read only by layers that are not checked: { source: [layers] }. */
export function uncheckedSources(layerSources, notChecked) {
  const checked = new Set()
  const unchecked = {}
  for (const [key, srcs] of Object.entries(layerSources)) {
    for (const s of srcs) {
      if (notChecked[key]) (unchecked[s] ||= []).push(key)
      else checked.add(s)
    }
  }
  for (const s of checked) delete unchecked[s]
  return unchecked
}

/** The record fields the published files of these layers carry (data/layers.json and its files, under root). */
export function publishedFields(root, layers) {
  const fields = new Set()
  let manifest = []
  try { manifest = JSON.parse(fs.readFileSync(path.join(root, 'data', 'layers.json'), 'utf8')) } catch { return fields }
  for (const m of manifest) {
    if (!layers.includes(m.key)) continue
    for (const f of m.files || []) {
      let recs = []
      try { recs = JSON.parse(fs.readFileSync(path.join(root, f.file), 'utf8')) } catch { continue }
      for (const r of Array.isArray(recs) ? recs : []) for (const k of Object.keys(r)) fields.add(k)
    }
  }
  return fields
}

/** The records with only the given fields. */
export const publicCopy = (records, fields) => (Array.isArray(records) ? records : [])
  .map((r) => Object.fromEntries(Object.entries(r || {}).filter(([k]) => fields.has(k))))

/**
 * Write, into the copy of the repository, the public part of each unchecked source's working file, so the build in
 * the copy sees a whole map (curated places de-duplicate other layers) without the private fields.
 */
export function putPublicCopies({ repo, tree, workLayers, unchecked }) {
  for (const [s, layers] of Object.entries(unchecked)) {
    const work = path.join(repo, workLayers, `${s}.json`)
    if (!fs.existsSync(work)) continue
    let recs = null
    try { recs = JSON.parse(fs.readFileSync(work, 'utf8')) } catch { continue }
    const out = path.join(tree, workLayers, `${s}.json`)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, JSON.stringify(publicCopy(recs, publishedFields(tree, layers))))
  }
}
