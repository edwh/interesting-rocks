// The place nearest to the position, for the emulator's `fix` beacon (REQ-06; an id and a distance, never a coordinate).
// The controller asks for it at once, on every fix, and may not wait for the database. So the answer given is the last one
// read, its distance made again for the new fix, and the read for the new fix is started in the background when none is
// running and the position has moved on. The first fix has no answer yet (the beacon says only the accuracy).
import { distanceMetres } from '@rocks/core/geo'
import type { LatLon } from '@rocks/core/geo'
import type { Fix, PlacesStore } from '@rocks/core/ports'

/** A new read is started when the position is this far from where the last one was made. */
export const RENEW_AFTER_M = 25

type Source = Pick<PlacesStore, 'nearest'>

export function nearestPlaceNamer(
  store: () => Source | null,
  onError?: (e: unknown) => void,
): (fix: Fix) => { id: string; dm: number } | null {
  let known: { id: string; at: LatLon } | null = null
  let readAt: LatLon | null = null
  let reading = false
  return (fix) => {
    const here: LatLon = [fix.lat, fix.lon]
    const src = store()
    if (src !== null && !reading && (readAt === null || distanceMetres(readAt, here) > RENEW_AFTER_M)) {
      reading = true
      readAt = here
      void src
        .nearest({ lat5: Math.round(fix.lat * 100_000), lon5: Math.round(fix.lon * 100_000) }, 1, {})
        .then((rows) => {
          const r = rows[0]
          known = r === undefined ? null : { id: r.id, at: [r.lat5 / 100_000, r.lon5 / 100_000] }
        })
        .catch((e) => {
          readAt = null
          onError?.(e)
        })
        .finally(() => {
          reading = false
        })
    }
    return known === null ? null : { id: known.id, dm: distanceMetres(here, known.at) }
  }
}
