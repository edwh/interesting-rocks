#!/usr/bin/env node
// Writes the fixtures the points readers share (data.md 2.4): `core/fixtures/places/v1/points.hex`, the points file of
// fixture v1 as hex, and `core/fixtures/places/points-queries.json`: 12 radius queries and 6 box queries with their
// expected row numbers. The expected numbers are found here by a linear scan over the database rows with a haversine
// written in this file, not by the reader they test; no place lies within 0.5 m of a radius boundary, so floating-point
// rounding cannot decide a result. The TypeScript and Kotlin readers both run the file.
//
//   node scripts/app/lib/make-points-queries.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { canonicalJson } from './build.mjs'
import { FIXTURES, OUT, buildFixture, readJson } from './fixtures.mjs'

const R = 6371000
const rad = Math.PI / 180
const haversine = (la1, lo1, la2, lo2) => {
  const a = Math.sin(((la2 - la1) / 1e5 / 2) * rad) ** 2 + Math.cos((la1 / 1e5) * rad) * Math.cos((la2 / 1e5) * rad) * Math.sin(((lo2 - lo1) / 1e5 / 2) * rad) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

export function hexOf(bytes) {
  const lines = []
  for (let i = 0; i < bytes.length; i += 16) lines.push(Array.from(bytes.subarray(i, i + 16), (b) => b.toString(16).padStart(2, '0')).join(' '))
  return `${lines.join('\n')}\n`
}

function make() {
  const { files } = buildFixture('v1', path.join(OUT, 'points-queries'))
  const db = new DatabaseSync(files.db, { readOnly: true })
  const rows = db.prepare('SELECT n, id, lat5, lon5 FROM places ORDER BY n').all().map((r) => ({ ...r }))
  const byId = new Map(rows.map((r) => [r.id, r]))
  const roles = readJson(path.join(FIXTURES, 'v1/roles.json'))
  const at = (role) => byId.get(roles[role].id)
  db.close()

  /** The radius found by growing `r` a metre at a time until no place is within half a metre of the boundary. */
  const radius = (lat5, lon5, r) => {
    for (;;) {
      if (!rows.some((p) => Math.abs(haversine(lat5, lon5, p.lat5, p.lon5) - r) < 0.5)) return r
      r += 1
    }
  }
  const circle = (name, lat5, lon5, r) => {
    const radiusM = radius(lat5, lon5, r)
    const hits = rows
      .map((p) => ({ n: p.n, d: haversine(lat5, lon5, p.lat5, p.lon5) }))
      .filter((h) => h.d <= radiusM)
      .sort((a, b) => a.d - b.d || a.n - b.n)
    return { expect: hits.map((h) => h.n), lat5, lon5, name, radiusM }
  }
  const box = (name, b) => ({
    box: b,
    expect: rows.filter((p) => p.lat5 >= b.la0 && p.lat5 <= b.la1 && p.lon5 >= b.lo0 && p.lon5 <= b.lo1).map((p) => p.n).sort((a, b) => a - b),
    name,
  })

  const a = at('angelOfTheNorth')
  const l1 = at('londonCell1')
  const l5 = at('londonCell5')
  const s1 = at('samePoint1')
  const z = at('lonNearZero1')
  const n = at('northernmost')
  const e = at('easternmost')
  const radiusQueries = [
    circle('Angel of the North, 500 m', a.lat5, a.lon5, 500),
    circle('Angel of the North, 5 km', a.lat5, a.lon5, 5000),
    circle('central London, 400 m', l1.lat5, l1.lon5, 400),
    circle('central London, 1 km', l1.lat5, l1.lon5, 1000),
    circle('central London, 60 m from another place', l5.lat5, l5.lon5, 60),
    circle('six places on one point, 10 m', s1.lat5, s1.lon5, 10),
    circle('30 m north of that point, 40 m', s1.lat5 + 27, s1.lon5, 40),
    circle('next to the Greenwich meridian, 2 km', z.lat5, z.lon5, 2000),
    circle('the northernmost place, 100 m', n.lat5, n.lon5, 100),
    circle('the easternmost place, 1.5 km', e.lat5, e.lon5, 1500),
    circle('mid England, 100 km', 5250000, -150000, 100000),
    circle('nothing near, 300 m', 5500000, -400000, 300),
  ]
  const lc = Math.floor((l1.lat5 - 4900000) / 1000)
  const lcol = Math.floor((l1.lon5 + 1100000) / 2000)
  const boxQueries = [
    box('the grid cell of central London, edge to edge', { la0: 4900000 + lc * 1000, la1: 4900000 + lc * 1000 + 999, lo0: -1100000 + lcol * 2000, lo1: -1100000 + lcol * 2000 + 1999 }),
    box('the whole data bounds', { la0: 4980000, la1: 6100000, lo0: -1070000, lo1: 200000 }),
    box('across the Greenwich meridian column border', { la0: 5000000, la1: 5300000, lo0: -3000, lo1: 3000 }),
    box('a single row, one latitude only', { la0: l1.lat5, la1: l1.lat5, lo0: -1070000, lo1: 200000 }),
    box('a box partly outside the bounds', { la0: 4000000, la1: 5000000, lo0: -2000000, lo1: -800000 }),
    box('a box in the sea', { la0: 5500000, la1: 5510000, lo0: -400000, lo1: -390000 }),
  ]
  const queries = {
    boxQueries,
    description: 'Radius and box queries on the points file of fixture v1 (v1/points.hex), with the row numbers they must return. Radius answers are nearest first, ties by row number; box answers ascend.',
    file: 'places/v1/points.hex',
    fixture: 'places/points-queries',
    provenance: 'expected answers found by a linear scan over the fixture v1 database rows with a haversine of radius 6,371,000 m, written in scripts/app/lib/make-points-queries.mjs; no place within 0.5 m of a boundary',
    radiusQueries,
    schema: 1,
  }
  return { queries, points: fs.readFileSync(files.points) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { queries, points } = make()
  fs.writeFileSync(path.join(FIXTURES, 'v1/points.hex'), hexOf(points))
  fs.writeFileSync(path.join(FIXTURES, 'points-queries.json'), canonicalJson(queries))
  const sizes = queries.radiusQueries.map((q) => q.expect.length).join(' ')
  console.log(`radius answers: ${sizes}; box answers: ${queries.boxQueries.map((q) => q.expect.length).join(' ')}`)
}
