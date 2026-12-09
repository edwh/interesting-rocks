/// <reference types="node" />
// Test support: the data build's fixture repositories (core/fixtures/places/v1 and v2) built into real places
// databases, points files and manifests, by running scripts/app/build-app-db.mjs once per fixture and keeping the
// output in build/fixture-data/<v> (git-ignored). The build is deterministic, so concurrent test runs that build the
// same fixture write the same bytes; each builds in its own folders (the bundle and the builder's work folder, which
// would otherwise be the shared build/app-data/fixture-<v>: on a fresh checkout, as in CI, vitest's workers built it
// at once and broke each other's files) and renames the bundle into place.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { parseManifest } from '@rocks/core/data'
import type { Manifest } from '@rocks/core/ports'

export interface BuiltFixture {
  dir: string
  manifest: Manifest
  manifestText: string
  /** The unzipped places database and points file. */
  db: Uint8Array
  points: Uint8Array
  /** The files as served (gzip). */
  dbGz: Uint8Array
  pointsGz: Uint8Array
}

const repoRoot = () => path.resolve(process.cwd(), '..')
const cache = new Map<string, BuiltFixture>()

/** Plain Uint8Array over a copy: wasm refuses a Node Buffer. */
const plain = (b: Uint8Array): Uint8Array => new Uint8Array(b)

export function buildFixture(version: 'v1' | 'v2'): BuiltFixture {
  const cached = cache.get(version)
  if (cached) return cached
  const out = path.join(repoRoot(), 'build/fixture-data', version)
  if (!existsSync(path.join(out, 'manifest.json'))) {
    const tmp = `${out}.tmp-${process.pid}-${Date.now()}`
    const work = `${tmp}-work`
    mkdirSync(path.dirname(out), { recursive: true })
    const r = spawnSync(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', path.join(repoRoot(), 'scripts/app/build-app-db.mjs'), '--fixture', version, '--out', work, '--bundle', tmp, '--quiet'],
      { cwd: repoRoot(), encoding: 'utf8' },
    )
    rmSync(work, { recursive: true, force: true })
    if (r.status !== 0) throw new Error(`building fixture ${version} failed (${r.status}): ${r.stdout}${r.stderr}`)
    try {
      renameSync(tmp, out)
    } catch {
      // another run got there first; its output is the same bytes
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  const manifestText = readFileSync(path.join(out, 'manifest.json'), 'utf8')
  const parsed = parseManifest(manifestText)
  if (!parsed.ok) throw new Error(`fixture ${version} manifest: ${parsed.detail}`)
  const manifest = parsed.manifest
  const dbGz = readFileSync(path.join(out, manifest.db.file))
  const pointsGz = readFileSync(path.join(out, manifest.points.file))
  const built: BuiltFixture = {
    dir: out,
    manifest,
    manifestText,
    db: plain(gunzipSync(dbGz)),
    points: plain(gunzipSync(pointsGz)),
    dbGz: plain(dbGz),
    pointsGz: plain(pointsGz),
  }
  cache.set(version, built)
  return built
}
