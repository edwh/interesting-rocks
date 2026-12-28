// "Share GPX file" (ux.md S-07): the whole match set of the current list, not a page of it, as GPX 1.1 through the
// system share sheet. The file's own text (its title) is file content, not screen text. The words of access are
// the same ones the list uses.
import { layerCreditsFor } from '@rocks/core/credits'
import { buildGpx, gpxFileName } from '@rocks/core/gpx'
import type { GpxPlace } from '@rocks/core/gpx'
import { kindOf } from '@rocks/core/places'
import { accessKey } from '@rocks/core/places'
import type { LayerRow, PlacesStore } from '@rocks/core/ports'
import type { FilesPort } from '@rocks/core/ports'
import { accessText } from './model'
import type { ListPlace } from './model'

export const GPX_TITLE = 'Interesting Rocks'
const MIME = 'application/gpx+xml'
/** Cards are read this many at a time. */
const BATCH = 50

export interface GpxRequest {
  places: readonly ListPlace[]
  layers: readonly LayerRow[]
  visited: ReadonlyMap<string, string>
  wantedOnly: boolean
  nowMs: number
  siteUrl: string
}

/** The file for a list: the fields of the website's export, with the detail (note, grid reference) read from the card. */
export async function makeGpx(store: Pick<PlacesStore, 'card'>, r: GpxRequest): Promise<{ fileName: string; text: string }> {
  const byIdx = new Map(r.layers.map((l) => [l.idx, l]))
  const out: GpxPlace[] = []
  for (let i = 0; i < r.places.length; i += BATCH) {
    const slice = r.places.slice(i, i + BATCH)
    const cards = await Promise.all(slice.map((p) => store.card(p.n)))
    slice.forEach((p, k) => {
      const layer = byIdx.get(p.layer)
      const detail = cards[k]?.detail
      out.push({
        id: p.id,
        name: p.name,
        lat5: p.lat5,
        lon5: p.lon5,
        layerName: layer?.name ?? '',
        kind: layer ? kindOf(p, layer) : p.kind,
        place: p.place,
        about: detail?.about ?? null,
        note: detail?.note ?? null,
        grid: detail?.grid ?? null,
        accessLabel: accessText(accessKey(p.access) ?? 'unknown'),
        visitedOn: r.visited.get(p.id) ?? null,
      })
    })
  }
  // the credits of the layers whose places are in the file go with it
  const inFile = new Set(r.places.map((p) => p.layer))
  const credits = layerCreditsFor(r.layers, (l) => inFile.has(l.idx)).map((c) => `${c.name}: ${c.attribution}`)
  return { fileName: gpxFileName(r.wantedOnly), text: buildGpx(out, { title: GPX_TITLE, siteUrl: r.siteUrl, nowMs: r.nowMs, credits }) }
}

/** Makes the file and hands it to the share sheet. */
export async function shareGpx(files: Pick<FilesPort, 'exportFile'>, store: Pick<PlacesStore, 'card'>, r: GpxRequest): Promise<'shared' | 'saved' | 'cancelled'> {
  const f = await makeGpx(store, r)
  return files.exportFile({ fileName: f.fileName, mime: MIME, text: f.text })
}
