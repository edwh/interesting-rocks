// Test support for the screens of places the person adds (new-places.md section 2): a row of my_places as the store keeps
// it, and a place outbox held in memory that records what the screens ask of it. Only tests import this file.
import type { MyPlaceRow } from '@rocks/core/ports'
import type { NearbyPlace, PlaceAddInput, PlaceOutbox, PlaceSaveResult } from '@rocks/core/proposals'
import { proposalPlaceId } from '@rocks/core/proposals'

export const MY_ACCOUNT = 'acct-a@example.com'

/** Lower-case UUIDv7 client ids, as the phone makes them. */
export const CID = {
  a: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c01',
  b: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c02',
  c: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c03',
  d: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c04',
  e: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c05',
} as const

/** A row of my_places: by default sent and waiting to be checked, in the fixture layer `wells`, near the fixtures' places. */
export function myRow(o: Partial<MyPlaceRow> = {}): MyPlaceRow {
  const note = 'A stone trough under the holly, left of the gate.'
  return {
    clientId: CID.a,
    account: MY_ACCOUNT,
    state: 'sent',
    body: JSON.stringify({ note, pos: { lat: 54.03, lon: -2.505, method: 'map' }, day: '2026-12-08' }),
    name: 'Trough by the gate',
    layer: 'wells',
    lat5: 5403000,
    lon5: -250500,
    serverState: 'pending',
    reason: null,
    decidedDay: null,
    finalName: null,
    finalLayer: null,
    finalLat5: null,
    finalLon5: null,
    onMap: 0,
    markVisited: null,
    attempts: 1,
    nextAttemptAt: null,
    lastError: null,
    createdAt: Date.UTC(2026, 11, 8, 10, 0, 0),
    updatedAt: Date.UTC(2026, 11, 8, 10, 0, 0),
    ...o,
  }
}

/** The parts of PlaceOutbox the screens use, over an array. */
export class FakePlaceOutbox {
  rows: MyPlaceRow[]
  readonly added: PlaceAddInput[] = []
  readonly removed: string[] = []
  news = 0
  nearbyRows: NearbyPlace[] = []
  /** What add() answers; by default it saves the row as queued. */
  addAnswer: ((i: PlaceAddInput) => PlaceSaveResult) | null = null
  private listeners: (() => void)[] = []

  constructor(rows: MyPlaceRow[] = []) {
    this.rows = rows
  }
  isEnabled(): boolean {
    return true
  }
  async mine(): Promise<MyPlaceRow[]> {
    return [...this.rows].sort((a, b) => b.createdAt - a.createdAt)
  }
  async one(clientId: string): Promise<MyPlaceRow | null> {
    return this.rows.find((r) => r.clientId === clientId) ?? null
  }
  async nearby(): Promise<NearbyPlace[]> {
    return this.nearbyRows
  }
  askForNews(): void {
    this.news++
  }
  subscribe(cb: () => void): () => void {
    this.listeners.push(cb)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== cb)
    }
  }
  async add(i: PlaceAddInput): Promise<PlaceSaveResult> {
    this.added.push(i)
    const answer = this.addAnswer?.(i) ?? { ok: true as const, clientId: i.id, placeId: proposalPlaceId(i.id) }
    if (answer.ok) {
      this.rows.push(myRow({ clientId: i.id, state: 'queued', serverState: null, attempts: 0, name: i.name, layer: i.layer, lat5: Math.round(i.pos.lat * 1e5), lon5: Math.round(i.pos.lon * 1e5), createdAt: Date.now() }))
      this.changed()
    }
    return answer
  }
  async remove(clientId: string): Promise<'deleted' | 'queued' | null> {
    const row = this.rows.find((r) => r.clientId === clientId)
    if (!row) return null
    this.removed.push(clientId)
    this.rows = this.rows.filter((r) => r.clientId !== clientId)
    this.changed()
    return row.state === 'queued' || row.state === 'failed' ? 'deleted' : 'queued'
  }
  changed(): void {
    for (const l of this.listeners) l()
  }
  /** As the account side holds it. */
  asOutbox(): PlaceOutbox {
    return this as unknown as PlaceOutbox
  }
}
