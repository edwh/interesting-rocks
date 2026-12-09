/// <reference types="node" />
// Test support for reconciliation: the fixture repositories (core/fixtures/places/v1 and v2) read as rows, and
// in-memory stand-ins for the two stores that keep the rules of data.md 7.2 (relink as one step). Only test files
// import this; the real stores are tested against the same scenarios on real SQLite in mobile/.
import { readFileSync } from 'node:fs'
import type { LinkRow, NearRow, OrphanRow, PlaceRow, PlaceSnap, TrackedPlace } from '../ports/storage'
import { distanceMetres } from '../geo/distance'
import type { ReconcilePlaces, ReconcileUser } from './reconcile'

const FIXTURES = new URL('../../fixtures/places/', import.meta.url)
const read = (rel: string): unknown => JSON.parse(readFileSync(new URL(rel, FIXTURES), 'utf8'))

export interface FixtureRole {
  id: string
  layer: string
  name: string
}
export interface FixtureData {
  layers: { idx: number; key: string }[]
  rows: PlaceRow[]
  aliases: Record<string, string>
  roles: Record<string, FixtureRole>
}

/** A fixture repository as the build reads it: layers.json, each layer file, roles.json and the aliases. */
export function loadFixture(version: 'v1' | 'v2'): FixtureData {
  const layersJson = read(`${version}/data/layers.json`) as { key: string; files: { tier: number; file: string }[] }[]
  const layers = layersJson.map((l, idx) => ({ idx, key: l.key }))
  const rows: PlaceRow[] = []
  layersJson.forEach((l, idx) => {
    for (const f of l.files) {
      const recs = read(`${version}/${f.file}`) as { id: string; name: string; ll: [number, number]; access?: string }[]
      for (const r of recs) {
        rows.push({
          n: 0,
          id: r.id,
          layer: idx,
          tier: f.tier as 1 | 2,
          access: 2,
          approx: null,
          photos: 0,
          lat5: Math.round(r.ll[0] * 1e5),
          lon5: Math.round(r.ll[1] * 1e5),
          name: r.name.trim(),
          kind: null,
          grade: null,
          place: null,
          seen: null,
        })
      }
    }
  })
  rows.sort((a, b) => a.layer - b.layer || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  rows.forEach((r, i) => (r.n = i + 1))
  let aliases: Record<string, string> = {}
  try {
    aliases = read('v2/scripts/layers/id-aliases.json') as Record<string, string>
  } catch {
    aliases = {}
  }
  return { layers, rows, aliases: version === 'v2' ? aliases : {}, roles: read(`${version}/roles.json`) as Record<string, FixtureRole> }
}

export function snapOf(fx: FixtureData, id: string): PlaceSnap {
  const r = fx.rows.find((x) => x.id === id)
  if (!r) throw new Error(`fixture has no ${id}`)
  return { placeId: r.id, name: r.name, layer: fx.layers[r.layer]!.key, lat5: r.lat5, lon5: r.lon5 }
}

/** The places side: rows by id, aliases and a brute-force radius search. Records every byIds call. */
export class MemPlaces implements ReconcilePlaces {
  readonly byIdsCalls: number[] = []
  readonly info: ReconcilePlaces['info']
  readonly rows: PlaceRow[]
  private byId = new Map<string, PlaceRow>()
  private aliasMap: Record<string, string>
  constructor(layers: { idx: number; key: string }[], rows: PlaceRow[], aliasMap: Record<string, string> = {}) {
    this.rows = rows
    this.aliasMap = aliasMap
    this.info = { layers }
    for (const r of rows) this.byId.set(r.id, r)
  }
  async byIds(ids: readonly string[]): Promise<PlaceRow[]> {
    this.byIdsCalls.push(ids.length)
    return ids.flatMap((i) => (this.byId.has(i) ? [this.byId.get(i)!] : []))
  }
  async aliases(old: readonly string[]): Promise<Map<string, string>> {
    return new Map(old.flatMap((o) => (this.aliasMap[o] !== undefined ? [[o, this.aliasMap[o]!] as [string, string]] : [])))
  }
  async within(c: { lat5: number; lon5: number }, radiusM: number, limit: number): Promise<NearRow[]> {
    return this.rows
      .map((r) => ({ ...r, distM: distanceMetres([c.lat5 / 1e5, c.lon5 / 1e5], [r.lat5 / 1e5, r.lon5 / 1e5]) }))
      .filter((r) => r.distM <= radiusM)
      .sort((a, b) => a.distM - b.distM || a.n - b.n)
      .slice(0, limit)
  }
}

interface MemMark {
  placeId: string
  on: string
  snap: PlaceSnap
  updatedAt: number
  removed: 0 | 1
  dirty: 0 | 1
}

/** The user side: visited, wishlist, orphans, links and settings, with relink as data.md 7.2 writes it. */
export class MemUser implements ReconcileUser {
  visited = new Map<string, MemMark>()
  wishlist = new Map<string, MemMark>()
  orphans = new Map<string, OrphanRow>()
  links = new Map<string, LinkRow>()
  settings = new Map<string, string>()
  /** Queued reports and the like are never touched by reconcile; tests put a sentinel here and compare. */
  reports: unknown[] = []

  mark(table: 'visited' | 'wishlist', snap: PlaceSnap, on: string, now = 1): void {
    this[table].set(snap.placeId, { placeId: snap.placeId, on, snap, updatedAt: now, removed: 0, dirty: 0 })
  }

  async listTracked(limit: number, offset: number): Promise<TrackedPlace[]> {
    const ids = new Map<string, PlaceSnap>()
    for (const o of this.orphans.values()) ids.set(o.placeId, { placeId: o.placeId, name: o.snapName, layer: o.snapLayer, lat5: o.snapLat5, lon5: o.snapLon5 })
    for (const m of this.wishlist.values()) if (!m.removed) ids.set(m.placeId, m.snap)
    for (const m of this.visited.values()) if (!m.removed) ids.set(m.placeId, m.snap)
    return [...ids.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .slice(offset, offset + limit)
      .map(([placeId, s]) => ({ placeId, snapName: s.name, snapLayer: s.layer, snapLat5: s.lat5, snapLon5: s.lon5 }))
  }
  async listOrphans(o: { includeDismissed: boolean }): Promise<OrphanRow[]> {
    return [...this.orphans.values()].filter((x) => o.includeDismissed || !x.dismissed)
  }
  async refreshSnapshot(placeId: string, snap: PlaceSnap): Promise<void> {
    for (const t of [this.visited, this.wishlist]) {
      const m = t.get(placeId)
      if (m) m.snap = { ...snap, placeId }
    }
  }
  async relink(oldId: string, newId: string, newSnap: PlaceSnap, how: string, needsConfirm: boolean, dataVersion: string, now: number): Promise<void> {
    for (const t of [this.visited, this.wishlist]) {
      const old = t.get(oldId)
      if (!old || old.removed) continue
      const existing = t.get(newId)
      if (existing && !existing.removed) {
        if (old.on < existing.on) existing.on = old.on
        existing.dirty = 1
        existing.updatedAt = now
      } else {
        t.set(newId, { ...old, placeId: newId, snap: { ...newSnap, placeId: newId }, updatedAt: now, dirty: 1, removed: 0 })
      }
      t.set(oldId, { ...old, removed: 1, dirty: 1, updatedAt: now })
    }
    this.links.set(oldId, { oldId, newId, how, needsConfirm: needsConfirm ? 1 : 0, dataVersion, at: now })
    this.orphans.delete(oldId)
  }
  async upsertOrphan(o: OrphanRow): Promise<void> {
    this.orphans.set(o.placeId, o)
  }
  async deleteOrphan(placeId: string): Promise<void> {
    this.orphans.delete(placeId)
  }
  async setSetting(key: string, value: string): Promise<void> {
    this.settings.set(key, value)
  }
}
