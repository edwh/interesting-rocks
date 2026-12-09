// Files that `make data` writes into the app folder are never committed by accident (K2).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

test('ST-IGNORE-01 the data build\'s outputs in mobile/public are ignored by git [REQ-05]', () => {
  for (const f of ['mobile/public/basemap/overview.pmtiles', 'mobile/public/data/snapshot/manifest.json']) {
    const r = spawnSync('git', ['check-ignore', '-q', f], { cwd: ROOT })
    assert.equal(r.status, 0, `${f} is ignored`)
  }
})
