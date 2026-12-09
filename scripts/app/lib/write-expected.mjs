#!/usr/bin/env node
// Writes the golden `expected.json` next to a fixture: the identity of what the build makes from it. The content hash
// holds on every machine; the raw and gzip hashes hold only on the pinned toolchain (data.md 4.3), which the file
// records, so a test checks them only when it runs on the same Node and SQLite.
//
//   node scripts/app/lib/write-expected.mjs v1|v2
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalJson } from './build.mjs'
import { buildFixture } from './fixtures.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

export function expectedFor(manifest) {
  return {
    contentHash: manifest.contentHash,
    counts: manifest.counts,
    dataVersion: manifest.dataVersion,
    db: { bytes: manifest.db.bytes, gzipBytes: manifest.db.gzipBytes, gzipSha256: manifest.db.gzipSha256, sha256: manifest.db.sha256 },
    points: { bytes: manifest.points.bytes, gzipBytes: manifest.points.gzipBytes, gzipSha256: manifest.points.gzipSha256, sha256: manifest.points.sha256 },
    repairs: manifest.repairs,
    toolchain: { node: manifest.builtWith.node, sqlite: manifest.builtWith.sqlite },
    warnings: manifest.warnings,
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const v = process.argv[2]
  if (!/^v[0-9]+$/.test(v ?? '')) {
    console.error('usage: write-expected.mjs v1|v2')
    process.exit(2)
  }
  const { manifest } = buildFixture(v, path.join(ROOT, 'build/app-data/test', `expected-${v}`))
  fs.writeFileSync(path.join(ROOT, 'core/fixtures/places', v, 'expected.json'), canonicalJson(expectedFor(manifest)))
  console.log(`wrote ${v}/expected.json for ${manifest.dataVersion}`)
}
