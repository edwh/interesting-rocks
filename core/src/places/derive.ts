/** The fields of a layer row that the place rules read. A `LayerRow` fits. */
export interface DeriveLayer {
  kinds?: Readonly<Record<string, string>> | null
  urlPrefixes?: Readonly<Record<string, string>> | null
}

/**
 * The type of a place: its own kind, else the layer's kind for its grade (mirrors `js/main.js` and `js/modal.js`).
 * Compact layers drop `kind` when it equals the layer's, so every reader must rebuild it (D-DATA-02).
 */
export function kindOf(place: { kind?: string | null; grade?: string | null }, layer: DeriveLayer): string | null {
  return place.kind || (place.grade ? layer.kinds?.[place.grade] : undefined) || null
}

/**
 * The "More info" link: the record's own, else the first of the layer's id prefixes that the id starts with
 * (in the manifest's key order) plus the rest of the id (mirrors `urlFor` in `js/modal.js`). Null when there is none.
 */
export function placeUrl(layer: DeriveLayer, place: { id: string }, detail?: { url?: string | null } | null): string | null {
  if (detail?.url) return detail.url
  for (const [prefix, base] of Object.entries(layer.urlPrefixes ?? {})) {
    if (place.id.startsWith(prefix)) return base + place.id.slice(prefix.length)
  }
  return null
}

const degrees = (lat5: number): string => String(lat5 / 100_000)

/** "Directions" for the phone's maps app: a `geo:` link with the position and the name as its label (WEB-076). */
export function directionsUri(lat5: number, lon5: number, name: string): string {
  const at = `${degrees(lat5)},${degrees(lon5)}`
  const label = encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29')
  return `geo:${at}?q=${at}(${label})`
}

/** The website's own directions link, for a phone with no maps app (WEB-076). */
export function webDirectionsUrl(lat5: number, lon5: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${degrees(lat5)},${degrees(lon5)}`
}
