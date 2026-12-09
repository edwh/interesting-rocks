// The fixture places as the tests read them (testing.md 4.4): ids, names and positions come from the same files the
// data build turned into the app's database, so a change of fixture moves the tests with it. No test code lives here.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot } from './ports'

export interface FixturePlace {
  id: string
  layer: string
  name: string
  lat: number
  lon: number
  tier: number
  access: string
  photos: number
}
export interface FixtureLayer {
  key: string
  name: string
  attribution: string
}

const dir = (): string => join(repoRoot(), 'core', 'fixtures', 'places', 'v1', 'data')

let places: FixturePlace[] | null = null

/** Every place of the fixture, in file order. */
export function fixturePlaces(): FixturePlace[] {
  if (places) return places
  const out: FixturePlace[] = []
  const layersDir = join(dir(), 'layers')
  for (const f of readdirSync(layersDir).sort()) {
    const rows = JSON.parse(readFileSync(join(layersDir, f), 'utf8')) as Array<Record<string, unknown>>
    for (const r of rows) {
      const ll = r.ll as [number, number]
      out.push({
        id: String(r.id),
        // A compact record carries no `cat`: its layer is the file's name ("artwork-1.json" is the layer "artwork").
        layer: String(r.cat ?? f.replace(/-\d+\.json$/, '')),
        name: String(r.name),
        lat: ll[0],
        lon: ll[1],
        tier: Number(r.tier ?? 1),
        access: String(r.access ?? ''),
        photos: Array.isArray(r.photos) ? r.photos.length : 0,
      })
    }
  }
  places = out
  return out
}

/** The layers in the order the manifest gives them. */
export function fixtureLayers(): FixtureLayer[] {
  return JSON.parse(readFileSync(join(dir(), 'layers.json'), 'utf8')) as FixtureLayer[]
}

export function fixturePlace(id: string): FixturePlace {
  const p = fixturePlaces().find((x) => x.id === id)
  if (!p) throw new Error(`no fixture place ${id}`)
  return p
}

/** Great-circle distance in metres (the same sphere radius as the website). */
export function metresBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h))
}
