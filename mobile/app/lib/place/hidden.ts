// "Your filters hide this place on the map" (ux.md S-08): a place opened from a link, the list or a search can be one
// the filters would not draw. The decision is the core's `isShown`, the same one the map and the list use (WEB-025).
import { createShownContext, isShown } from '@rocks/core/filters'
import type { FilterLayer, Filters, IdSet, NearArea, ShownPlace } from '@rocks/core/filters'

export function hiddenByFilters(
  place: ShownPlace,
  o: { filters: Filters; layers: readonly FilterLayer[]; visited: IdSet; wanted: IdSet; near: NearArea | null },
): boolean {
  return !isShown(place, createShownContext(o.filters, o.layers, o.visited, o.wanted, o.near))
}
