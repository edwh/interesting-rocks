// A small repository for the checker's command-line tests, in a temporary folder: layers whose fetch scripts copy
// local "upstream" files, the real scripts/build-layers.mjs, and checker settings with no network, no OSM and a
// stand-in for the app's data build. Each job's command can be replaced (and the layer's fetch command with it, so
// the checker's settings still match scripts/layers.config.json).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(HERE, '..', '..', '..', '..')
export const CLI = path.join(REPO, 'scripts', 'checker', 'check.mjs')
export const NOW = '2026-12-09T03:00:00.000Z'

const LAYER = (key, name, fetch) => ({ key, name, icon: 'star', color: '#e34948', ink: '#ffffff', family: 'old', description: `${name} in Britain.`,
  source: 'Fixture', licence: 'CC0', attribution: 'Fixture data.', defaultOn: true, fetch })
export const rec = (n, o = {}) => ({ id: `wd-q${n}`, name: `Stone ${n}`, ll: [54 + n / 100, -3], kind: 'Standing stone', src: `wikidata Q${n}`, fetched: '2026-11-21', ...o })

/**
 * keys: { key: records }, in layer order. commands: { key: command } to replace a fetch command. settings: merged
 * into the checker's config. layers: { key: fields } added to a layer's entry (claims, for example).
 */
export function makeRepo({ keys, commands = {}, settings = {}, layers = {} }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'checker-repo-'))
  const repo = path.join(root, 'repo')
  const up = path.join(root, 'upstream')
  for (const d of ['scripts/fetchers', 'scripts/layers', 'scripts/work/layers', 'scripts/work/raw', 'data/layers', 'scripts/checker']) fs.mkdirSync(path.join(repo, d), { recursive: true })
  fs.mkdirSync(up)
  fs.copyFileSync(path.join(REPO, 'scripts', 'build-layers.mjs'), path.join(repo, 'scripts', 'build-layers.mjs'))
  fs.copyFileSync(path.join(REPO, 'scripts', 'layers', 'stable-id.mjs'), path.join(repo, 'scripts', 'layers', 'stable-id.mjs'))
  fs.copyFileSync(path.join(REPO, 'scripts', 'layers', 'fuller.mjs'), path.join(repo, 'scripts', 'layers', 'fuller.mjs'))
  fs.writeFileSync(path.join(repo, 'scripts', 'layers', 'overrides.json'), '{}')
  // The fetch script: notes each call in the upstream folder, then copies the upstream file.
  fs.writeFileSync(path.join(repo, 'scripts', 'fetchers', 'fetch.mjs'), `import fs from 'node:fs'
const k = process.argv[2]
fs.appendFileSync(${JSON.stringify(up)} + '/' + k + '.calls', 'x\\n')
fs.writeFileSync('scripts/work/layers/' + k + '.json', fs.readFileSync(${JSON.stringify(up)} + '/' + k + '.json'))
`)
  for (const [k, v] of Object.entries(keys)) {
    fs.writeFileSync(path.join(up, `${k}.json`), JSON.stringify(v))
    fs.writeFileSync(path.join(repo, 'scripts', 'work', 'layers', `${k}.json`), JSON.stringify(v))
  }
  const f = { root, repo, up, cfg: path.join(repo, 'scripts', 'checker', 'checker.config.json'), keys: Object.keys(keys), settings, layers }
  setCommands(f, commands)
  const b = spawnSync(process.execPath, ['scripts/build-layers.mjs'], { cwd: repo, encoding: 'utf8' })
  if (b.status !== 0) throw new Error(b.stderr)
  return f
}

/** Write the layers and the checker settings with these fetch commands. */
export function setCommands(f, commands = {}) {
  const cmd = (k) => commands[k] || `node scripts/fetchers/fetch.mjs ${k}`
  fs.writeFileSync(path.join(f.repo, 'scripts', 'layers.config.json'), JSON.stringify(f.keys.map((k) => ({ ...LAYER(k, `Layer ${k}`, cmd(k)), ...(f.layers?.[k] || {}) })), null, 1))
  const config = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts', 'checker', 'checker.config.json'), 'utf8'))
  Object.assign(config, {
    load: { max: 1e9, waitMinutes: 0, everyMinutes: 1 }, osm: null,
    appBuild: { script: path.join(HERE, 'fake-app-build.mjs'), baseline: 'scripts/app/baseline.json', maxRounds: 5 },
    judge: { enabled: false }, notChecked: {}, excludedCommands: {}, curatedArtists: {}, buildSeeds: [],
    jobs: f.keys.map((k) => ({ name: k, commands: [cmd(k)], writes: [k], intervalDays: 7 })),
    ...f.settings,
  })
  fs.writeFileSync(f.cfg, JSON.stringify(config, null, 1))
}

export const cli = (f, args, env = {}) => spawnSync(process.execPath, [CLI, ...args, '--repo', f.repo, '--config', f.cfg], { encoding: 'utf8', env: { ...process.env, CHECKER_NOW: NOW, ...env } })
export const cliAsync = (f, args, env = {}) => spawn(process.execPath, [CLI, ...args, '--repo', f.repo, '--config', f.cfg], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CHECKER_NOW: NOW, ...env } })
export const toolDir = (f) => path.join(f.repo, 'scripts', 'work', 'checker')
export const calls = (f, k) => (fs.existsSync(path.join(f.up, `${k}.calls`)) ? fs.readFileSync(path.join(f.up, `${k}.calls`), 'utf8').split('\n').filter(Boolean).length : 0)
export const latest = (f) => fs.readFileSync(path.join(toolDir(f), 'LATEST'), 'utf8').trim()
export const report = (f, name = latest(f)) => JSON.parse(fs.readFileSync(path.join(toolDir(f), 'runs', name, 'report.json'), 'utf8'))
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Wait until fn() is true, looking every 100 ms, for at most ms. */
export async function until(fn, ms = 15000) {
  for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100) }
  return false
}
