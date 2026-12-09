// The flow behind the Places near field (ux.md S-06, D-UX-25): what the lookup is doing, with stale answers
// dropped, and the places of the map offered while typing. Typing never reaches the network; only `lookup` does,
// and the page calls it on an explicit action.
import { localSuggestions, SUGGEST_MIN_CHARS } from '@rocks/core/filters'
import type { GeocoderPort, GeoHit, LayerRow, PlacesStore } from '@rocks/core/ports'
import { fold } from '@rocks/core/text'
import type { LocalPlace } from '~/components/near/suggest'

export type LookupStatus = 'idle' | 'looking' | 'none' | 'failed'

export interface LookupState {
  /** The answers for the text last looked up, or null when none were asked for. */
  hits: GeoHit[] | null
  status: LookupStatus
}

export class LookupFlow {
  private seq = 0
  state: LookupState = { hits: null, status: 'idle' }

  constructor(
    private readonly geocoder: GeocoderPort,
    private readonly changed: (s: LookupState) => void,
    private readonly picked: (hit: GeoHit) => void,
  ) {}

  private set(s: LookupState): void {
    this.state = s
    this.changed(s)
  }

  /** The text changed: earlier answers are for other text and an answer still on its way is dropped. */
  typed(): void {
    this.seq++
    if (this.state.hits !== null || this.state.status !== 'idle') this.set({ hits: null, status: 'idle' })
  }

  /** Asks postcodes.io for the text. With `pickFirst` the first answer is taken as the start point. */
  async lookup(text: string, pickFirst: boolean): Promise<void> {
    const mine = ++this.seq
    this.set({ hits: null, status: 'looking' })
    let hits: GeoHit[]
    try {
      hits = await this.geocoder.lookup(text)
    } catch {
      if (mine === this.seq) this.set({ hits: null, status: 'failed' })
      return
    }
    if (mine !== this.seq) return
    this.set({ hits, status: hits.length === 0 ? 'none' : 'idle' })
    const first = hits[0]
    if (pickFirst && first !== undefined) this.picked(first)
  }
}

const SUGGEST_POOL = 40

/** The places of the map whose name has the typed text: from 3 characters, up to 4, shortest name first (WEB-043). */
export async function findLocalPlaces(store: PlacesStore, layers: readonly LayerRow[], text: string): Promise<LocalPlace[]> {
  if (fold(text).length < SUGGEST_MIN_CHARS) return []
  const found = await store.search({ text, scope: 'everything', order: 'shortest', cap: SUGGEST_POOL })
  if (found.ns.length === 0) return []
  const rows = await store.byNumbers(found.ns)
  const byIdx = new Map(layers.map((l) => [l.idx, l]))
  return localSuggestions(rows, text).map((r) => {
    const layer = byIdx.get(r.layer)
    return {
      id: r.id,
      name: r.name,
      sub: [layer?.name, r.place].filter((s): s is string => !!s).join(' · '),
      lat5: r.lat5,
      lon5: r.lon5,
      icon: layer?.icon ?? 'star',
      color: layer?.color ?? '',
      ink: layer?.ink ?? '',
    }
  })
}
