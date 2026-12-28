// The overview map's file (data.md 12.3), read once and shared by the main map and the map of Which way?, so a second
// map never holds a second copy in memory. A failed read is forgotten, so the next map tries again.
const OVERVIEW_URL = `${import.meta.env?.BASE_URL ?? '/'}basemap/overview.pmtiles`

let reading: Promise<ArrayBuffer> | null = null

export function loadOverview(): Promise<ArrayBuffer> {
  if (reading !== null) return reading
  const attempt = (async () => {
    // An ordinary fetch of the whole file with no Range header: the app's own server cannot do ranges.
    const res = await fetch(OVERVIEW_URL)
    if (!res.ok) throw new Error(`${OVERVIEW_URL}: ${res.status}`)
    return res.arrayBuffer()
  })()
  reading = attempt
  attempt.catch(() => {
    if (reading === attempt) reading = null
  })
  return attempt
}
