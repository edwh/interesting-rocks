// Which of the person's own places the map draws as square pins, and how (new-places.md sections 2.6 and 3.4): only those
// placeStatus says are square (not while the public data holds the place, not one being removed), at the position shownPlace
// gives (the owner's corrected one once accepted), in the look of their state, named with their state. Pure.
import type { LayerRow, MyPlaceRow } from '@rocks/core/ports'
import { placeStatus, shownPlace } from '@rocks/core/proposals'
import type { OwnPin } from '~/lib/map/OwnPinLayer'
import { ownLook, ownPinHtml, ownPinLabel } from './look'

export function ownPins(rows: readonly MyPlaceRow[], layers: readonly Pick<LayerRow, 'key' | 'color' | 'ink' | 'icon'>[], selected: string | null): OwnPin[] {
  const out: OwnPin[] = []
  for (const r of rows) {
    const st = placeStatus(r)
    if (st === null || !st.square) continue
    const s = shownPlace(r)
    out.push({
      clientId: r.clientId,
      lat: s.lat5 / 1e5,
      lon: s.lon5 / 1e5,
      html: ownPinHtml(ownLook(s.layer, layers), st.look, r.clientId === selected),
      label: ownPinLabel(s.name, st),
    })
  }
  return out
}
