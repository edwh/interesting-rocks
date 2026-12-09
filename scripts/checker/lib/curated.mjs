// Candidates for the hand-curated layers, using only what the existing fetches already bring in: a place in a bulk
// layer (public art from Wikidata and OpenStreetMap, for example) credited to an artist of a curated layer, which
// the build did not already drop as a copy of a curated place. No new query is made.
import { fold } from '../../../core/src/text/fold.ts'
import { metres } from './util.mjs'

/**
 * built: { layerKey: records } of the dry-run build; layers: the layer configs; artists: { curatedKey: [names] or a
 * note meaning "the artists of the layer's own places" }.
 */
export function curatedCandidates(built, layers, artists) {
  const curated = layers.filter((l) => l.curated && artists[l.key])
  const out = []
  for (const L of curated) {
    const own = built[L.key] || []
    const names = Array.isArray(artists[L.key]) ? artists[L.key]
      : [...new Set(own.map((r) => r.artist).filter((a) => a && !/,|\band\b|various|unknown/i.test(a)))]
    const want = names.map((n) => fold(n)).filter((n) => n.length > 3)
    if (!want.length) continue
    for (const B of layers) {
      if (B.curated) continue
      for (const r of built[B.key] || []) {
        const artist = fold(r.artist || '')
        if (!artist || !want.some((w) => artist.includes(w))) continue
        if (own.some((c) => Array.isArray(c.ll) && Array.isArray(r.ll) && metres(c.ll, r.ll) < 150)) continue
        out.push({ layer: L.key, id: r.id, name: r.name, artist: r.artist, from: B.key, ll: r.ll })
      }
    }
  }
  return out.sort((a, b) => (a.layer < b.layer ? -1 : a.layer > b.layer ? 1 : a.id < b.id ? -1 : 1))
}
