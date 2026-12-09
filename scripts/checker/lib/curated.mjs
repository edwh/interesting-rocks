// Candidates for the hand-curated layers, using only what the existing fetches already bring in: a place in a bulk
// layer (public art from Wikidata and OpenStreetMap, for example) credited to an artist of a curated layer, which
// is not already on the layer's list. No new query is made.
//   - The artists: those the settings name, or else those with at least two places on the layer's own list.
//   - Already listed: within 150 m of a listed place, or with the same name as a listed place or its group (or one
//     name containing the other), so the separate figures of a listed work are not candidates.
//   - One candidate per name: the parts of one work mapped separately count once.
import { fold } from '../../../core/src/text/fold.ts'
import { metres } from './util.mjs'

const MIXED = /,|\band\b|\bwith\b|various|unknown|others|\(/i

function sameName(a, b) {
  if (!a || !b) return false
  if (a === b) return true
  const [s, l] = a.length <= b.length ? [a, b] : [b, a]
  return s.length >= 6 && l.includes(s)
}

/**
 * built: { layerKey: records } of the dry-run build; layers: the layer configs; artists: { curatedKey: [names] or a
 * note meaning "the artists of the layer's own places" }.
 */
export function curatedCandidates(built, layers, artists) {
  const curated = layers.filter((l) => l.curated && artists[l.key])
  const out = []
  for (const L of curated) {
    const own = built[L.key] || []
    let names = artists[L.key]
    if (!Array.isArray(names)) {
      const n = {}
      for (const r of own) if (r.artist && !MIXED.test(r.artist)) n[r.artist] = (n[r.artist] || 0) + 1
      names = Object.keys(n).filter((a) => n[a] >= 2)
    }
    const want = names.map((x) => fold(x)).filter((x) => x.length > 3)
    if (!want.length) continue
    const listed = own.flatMap((c) => [fold(c.name || ''), fold(c.group || '')]).filter(Boolean)
    const byName = new Map()
    for (const B of layers) {
      if (B.curated) continue
      for (const r of built[B.key] || []) {
        const artist = fold(r.artist || '')
        if (!artist || !want.some((w) => artist.includes(w))) continue
        if (own.some((c) => Array.isArray(c.ll) && Array.isArray(r.ll) && metres(c.ll, r.ll) < 150)) continue
        const name = fold(r.name || '')
        if (listed.some((x) => sameName(x, name))) continue
        const c = { layer: L.key, id: r.id, name: r.name, artist: r.artist, from: B.key, ll: r.ll }
        const prev = byName.get(name)
        if (!prev) byName.set(name, { ...c, parts: 1 })
        else { prev.parts++; if (c.id < prev.id) Object.assign(prev, { id: c.id, ll: c.ll, from: c.from }) }
      }
    }
    out.push(...byName.values())
  }
  return out.sort((a, b) => (a.layer < b.layer ? -1 : a.layer > b.layer ? 1 : a.id < b.id ? -1 : 1))
}
