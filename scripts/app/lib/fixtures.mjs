// Helpers for the data build tests: where the fixtures are, building one, copying one to change it, running the
// command line. Test output goes under build/app-data/test/ (git-ignored) and is removed by the test that made it.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from './build.mjs'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const FIXTURES = path.join(ROOT, 'core/fixtures/places')
export const OUT = path.join(ROOT, 'build/app-data/test')
export const PHOTOS_ROOT = path.join(ROOT, 'data/photos')
export const SCRIPT = path.join(ROOT, 'scripts/app/build-app-db.mjs')

export const fixtureDir = (v) => path.join(FIXTURES, v)
export const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
export const roles = (v) => readJson(path.join(fixtureDir(v), 'roles.json'))

/** Builds fixture v1 or v2 as `--fixture` does, into `out`; returns build()'s result. */
export function buildFixture(v, out, extra = {}) {
  return build({ repo: fixtureDir(v), photosRoot: PHOTOS_ROOT, out, tidyCredits: false, ...extra })
}

/** A fresh folder `build/app-data/test/<name>` (any older one is removed first). */
export function scratch(name) {
  const dir = path.join(OUT, name)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function removeScratch(name) {
  fs.rmSync(path.join(OUT, name), { recursive: true, force: true })
}

/** Copies a fixture to a scratch folder so a test can damage it. Returns the folder. */
export function copyFixture(v, name) {
  const dir = scratch(name)
  fs.cpSync(fixtureDir(v), dir, { recursive: true })
  return dir
}

/** Edits a JSON file of a copied fixture in place: `change(parsed)` may mutate it or return a replacement. */
export function editJson(file, change) {
  const data = readJson(file)
  const result = change(data)
  fs.writeFileSync(file, `${JSON.stringify(result === undefined ? data : result, null, 1)}\n`)
}

/** Runs the command line; returns { status, stdout, stderr }. */
export function runCli(args, env = {}) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, cwd: ROOT })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}
