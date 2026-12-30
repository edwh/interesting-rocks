// The round trip of a place added through the app into the map's data (new-places.md section 5), run by a browser test
// as the owner runs it, each step the project's own program:
//   1. `rocks-server places-current` and `corrections-current` against the test server's database (the same binary and
//      settings as the server the harness started), whose lists the daily update takes (scripts/checker/lib/places.mjs);
//   2. `scripts/layers/apply-corrections.mjs FILE --write` in a scratch tree, writing scripts/layers/app-places.json;
//   3. `scripts/build-layers.mjs` in that tree, whose config holds only the layers of the exported places and whose own
//      sources are empty, so its output is exactly the records and attribution the real build makes of added places;
//   4. those records and attributions put into a copy of the fixture data v1 (core/fixtures/places/v1), the snapshot the
//      app under test shipped with, and `scripts/app/build-app-db.mjs --fixture v1 --repo COPY --revision 1` building it
//      into build/fixture-data/places, which the host serves as the data scenario `places`.
// Step 4 stands in for the full layer build, which fetches every source: the fixture is the real data's small copy, and
// what an added place contributes to a layer is taken whole from step 3. Nothing of the repository is changed. No test
// code lives here.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { repoRoot } from './ports'

export interface ExportFile {
  version: number
  changes: unknown[]
  places?: Array<{ id: string; layer: string; name: string; ll: [number, number]; about?: string; added: string }>
  removed?: Array<{ id: string; layer: string }>
  [other: string]: unknown
}

function must(label: string, r: ReturnType<typeof spawnSync>): string {
  if (r.status !== 0) throw new Error(`${label} failed (exit ${r.status}): ${String(r.stderr)}\n${String(r.stdout)}`)
  return String(r.stdout)
}

/** One of the server's own commands, run beside it as the daily update does. */
export function serverCommand(args: string[], input = ''): string {
  const bin = process.env.IR_SERVER_BIN ?? ''
  const settings = JSON.parse(process.env.IR_SERVER_SETTINGS ?? '{}') as Record<string, string>
  if (bin === '') throw new Error('IR_SERVER_BIN is not set: the harness did not build the server')
  return must(`rocks-server ${args.join(' ')}`, spawnSync(bin, args, { env: { ...process.env, ...settings }, encoding: 'utf8', input }))
}

/** Step 1: what the server says belongs on the map, the added places and the corrections, written to `file` as apply-corrections reads it. */
export function exportForMap(file: string): ExportFile {
  const { places } = JSON.parse(serverCommand(['places-current'])) as Pick<ExportFile, 'places'>
  const all = { ...(JSON.parse(serverCommand(['corrections-current'])) as ExportFile), version: 3, places }
  writeFileSync(file, JSON.stringify(all))
  return all
}

/** The daily update has put every accepted correction on the map, and tells the server so. */
export function correctionsAreLive(): void {
  const { changes } = JSON.parse(serverCommand(['corrections-current'])) as { changes: Array<{ rows?: Array<{ id: number }> }> }
  serverCommand(['corrections-published'], JSON.stringify({ ids: changes.flatMap((c) => (c.rows ?? []).map((r) => r.id)) }))
}

export interface BuiltData {
  /** The folder the host serves as the scenario `places`. */
  dir: string
  dataVersion: string
  /** The number of places in it (the manifest's counts.places). */
  places: number
  /** What apply-corrections printed. */
  applied: string
  /** The records the layer build made of the added places, by layer. */
  records: Record<string, Array<Record<string, unknown>>>
}

/** Steps 2 to 4 for an export file. Throws with the program's own output when a step fails. */
export function buildDataWithAddedPlaces(exportPath: string): BuiltData {
  const root = repoRoot()
  const exp = JSON.parse(readFileSync(exportPath, 'utf8')) as ExportFile
  const keys = [...new Set((exp.places ?? []).map((p) => p.layer))]
  const work = mkdtempSync(join(tmpdir(), 'rocks-places-'))
  try {
    // 2 and 3: a scratch tree with the real config of those layers.
    const tree = join(work, 'tree')
    for (const d of ['scripts/work/layers', 'scripts/layers', 'data/layers']) mkdirSync(join(tree, d), { recursive: true })
    const config = (JSON.parse(readFileSync(join(root, 'scripts', 'layers.config.json'), 'utf8')) as Array<{ key: string }>).filter((l) => keys.includes(l.key))
    writeFileSync(join(tree, 'scripts', 'layers.config.json'), JSON.stringify(config))
    for (const k of keys) writeFileSync(join(tree, 'scripts', 'work', 'layers', `${k}.json`), '[]')
    writeFileSync(join(tree, 'scripts', 'layers', 'overrides.json'), '{}')
    const applied = must(
      'apply-corrections.mjs',
      spawnSync(process.execPath, [join(root, 'scripts', 'layers', 'apply-corrections.mjs'), exportPath, '--write', '--app-places', 'scripts/layers/app-places.json'], { cwd: tree, encoding: 'utf8' }),
    )
    must('build-layers.mjs', spawnSync(process.execPath, [join(root, 'scripts', 'build-layers.mjs')], { cwd: tree, encoding: 'utf8' }))
    const builtLayers = JSON.parse(readFileSync(join(tree, 'data', 'layers.json'), 'utf8')) as Array<{ key: string; attribution: string }>

    // 4: the fixture v1 with those records in their layers' files.
    const repo = join(work, 'fixture')
    cpSync(join(root, 'core', 'fixtures', 'places', 'v1'), repo, { recursive: true })
    const manifestPath = join(repo, 'data', 'layers.json')
    const layers = JSON.parse(readFileSync(manifestPath, 'utf8')) as Array<{ key: string; attribution: string; count: number; files: Array<{ tier: number; file: string; count: number }> }>
    const records: BuiltData['records'] = {}
    for (const name of readdirSync(join(tree, 'data', 'layers'))) {
      const hit = /^(.+)-(\d)\.json$/.exec(name)
      if (!hit) continue
      const [, key, tier] = hit as unknown as [string, string, string]
      const rows = JSON.parse(readFileSync(join(tree, 'data', 'layers', name), 'utf8')) as Array<Record<string, unknown>>
      records[key] = [...(records[key] ?? []), ...rows]
      const layer = layers.find((l) => l.key === key)
      if (!layer) throw new Error(`the fixture has no layer ${key}`)
      const rel = `data/layers/${key}-${tier}.json`
      let entry = layer.files.find((f) => f.tier === Number(tier))
      if (!entry) {
        entry = { tier: Number(tier), file: rel, count: 0 }
        layer.files.push(entry)
        writeFileSync(join(repo, rel), '[]')
      }
      const target = join(repo, entry.file)
      const existing = JSON.parse(readFileSync(target, 'utf8')) as unknown[]
      writeFileSync(target, JSON.stringify([...existing, ...rows]))
      entry.count += rows.length
      layer.count += rows.length
      layer.attribution = builtLayers.find((b) => b.key === key)?.attribution ?? layer.attribution
    }
    writeFileSync(manifestPath, JSON.stringify(layers, null, 1))

    const dir = join(root, 'build', 'fixture-data', 'places')
    rmSync(dir, { recursive: true, force: true })
    const out = must(
      'build-app-db.mjs',
      spawnSync(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', join(root, 'scripts', 'app', 'build-app-db.mjs'), '--fixture', 'v1', '--repo', repo, '--out', join(work, 'out'), '--bundle', dir, '--revision', '1'],
        { cwd: root, encoding: 'utf8' },
      ),
    )
    const version = /built (\S+):/.exec(out)?.[1]
    if (!version) throw new Error(`build-app-db.mjs said no version:\n${out}`)
    const places = (JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { counts: { places: number } }).counts.places
    return { dir, dataVersion: version, places, applied, records }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
