#!/usr/bin/env node
// Builds the places database, the points file and the manifest from data/layers.json and data/layers/*.json
// (data.md section 4). Node 22.21.1, no dependencies; it runs core/src/text/fold.ts, core/src/geo/cell.ts and
// core/src/points/points.ts directly by stripping types, and uses node:sqlite.
//
//   node --disable-warning=ExperimentalWarning scripts/app/build-app-db.mjs [flags]
//
// Exit code 0 passed, 1 a validation failure (the line starts with the rule's id, for example "F-03"), 2 a usage error.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { build } from './lib/build.mjs'
import { BuildFailure, UsageError } from './lib/errors.mjs'
import { DEFAULT_PHOTO_BASE } from './lib/schema.mjs'
import { verifyOutput } from './lib/verify.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '../..')

const USAGE = `usage: build-app-db.mjs [--repo DIR] [--fixture v1|v2] [--out DIR] [--bundle DIR] [--photos-root DIR]
       [--photo-base URL] [--revision N] [--baseline FILE] [--write-baseline] [--aliases FILE]
       [--accept CODE[,CODE]] [--verify DIR] [--quiet] [--report FILE]`

function main(argv) {
  let args
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: false,
      options: {
        repo: { type: 'string' },
        fixture: { type: 'string' },
        out: { type: 'string' },
        bundle: { type: 'string' },
        'photos-root': { type: 'string' },
        'photo-base': { type: 'string' },
        revision: { type: 'string' },
        baseline: { type: 'string' },
        'write-baseline': { type: 'boolean' },
        aliases: { type: 'string' },
        accept: { type: 'string', multiple: true },
        verify: { type: 'string' },
        quiet: { type: 'boolean' },
        report: { type: 'string' },
        help: { type: 'boolean' },
      },
    }).values
  } catch (e) {
    throw new UsageError(e.message)
  }
  if (args.help) {
    console.log(USAGE)
    return 0
  }
  const say = args.quiet ? () => {} : (line) => console.log(line)

  if (args.verify !== undefined) {
    const problems = verifyOutput(args.verify)
    for (const p of problems) console.error(`FAIL ${p.rule}: ${p.message}`)
    if (problems.length) return 1
    say(`verified ${args.verify}`)
    return 0
  }

  const o = { photoBase: args['photo-base'] ?? DEFAULT_PHOTO_BASE, accept: (args.accept ?? []).flatMap((s) => s.split(',')).filter(Boolean) }
  if (args.fixture !== undefined) {
    if (!/^v[0-9]+$/.test(args.fixture)) throw new UsageError(`--fixture must be v1 or v2, not ${args.fixture}`)
    o.repo = path.join(REPO_ROOT, 'core/fixtures/places', args.fixture)
    o.photosRoot = path.join(REPO_ROOT, 'data/photos')
    o.out = path.join(REPO_ROOT, 'build/app-data', `fixture-${args.fixture}`)
    // The fixtures hold the real data's untidy credits verbatim, and their versions are pinned (the app's tests name them).
    o.tidyCredits = false
  }
  if (args.repo !== undefined) o.repo = path.resolve(args.repo)
  o.repo ??= process.cwd()
  if (args.out !== undefined) o.out = path.resolve(args.out)
  o.out ??= path.join(REPO_ROOT, 'build/app-data/data')
  if (args['photos-root'] !== undefined) o.photosRoot = path.resolve(args['photos-root'])
  if (args.aliases !== undefined) o.aliasesFile = path.resolve(args.aliases)
  if (args.baseline !== undefined) o.baselineFile = path.resolve(args.baseline)
  if (args.revision !== undefined) {
    if (!/^\d+$/.test(args.revision)) throw new UsageError('--revision must be an integer')
    o.revision = Number(args.revision)
  }
  if (args.bundle !== undefined) o.bundle = path.resolve(args.bundle)
  if (args.report !== undefined) o.reportFile = path.resolve(args.report)
  o.writeBaseline = Boolean(args['write-baseline'])
  o.log = say

  const result = build(o)
  const m = result.manifest
  say(`built ${m.dataVersion}: ${m.counts.places} places, ${m.counts.layers} layers, ${m.counts.photoRows} photo rows in ${result.ms} ms`)
  say(`  database ${m.db.bytes} bytes (${m.db.gzipBytes} gzip), points ${m.points.bytes} bytes (${m.points.gzipBytes} gzip)`)
  say(`  repairs ${JSON.stringify(m.repairs)}`)
  say(`  warnings ${JSON.stringify(m.warnings)}`)
  if (result.report.accepted.length) say(`  accepted ${result.report.accepted.join(', ')}`)
  say(`  output ${result.outDir}`)
  return 0
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (e) {
  if (e instanceof BuildFailure) {
    console.error(`FAIL ${e.message}`)
    process.exitCode = 1
  } else if (e instanceof UsageError) {
    console.error(`${e.message}\n${USAGE}`)
    process.exitCode = 2
  } else throw e
}
