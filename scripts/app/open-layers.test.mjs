// The layers open to proposals of new places (new-places.md section 3.3): core/fixtures/places/open-layers.json, read
// by the app and the server, must agree with the layers of scripts/layers.config.json. DB-PLACE-05.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))

test('DB-PLACE-05 open-layers.json and layers.config.json agree: every key is a layer, every layer is in exactly one list, the open ones in the data order, and the proposal fixtures follow it [REQ-23]', () => {
  const config = readJson('scripts/layers.config.json').map((l) => l.key)
  const { open, closed } = readJson('core/fixtures/places/open-layers.json')
  const closedKeys = Object.keys(closed)

  const unknown = [...open, ...closedKeys].filter((k) => !config.includes(k))
  assert.deepEqual(unknown, [], 'keys that are not layers of scripts/layers.config.json')
  const inBoth = open.filter((k) => closedKeys.includes(k))
  assert.deepEqual(inBoth, [], 'layers both open and closed')
  const inNeither = config.filter((k) => !open.includes(k) && !closedKeys.includes(k))
  assert.deepEqual(inNeither, [], 'layers in neither list')
  assert.equal(new Set(open).size, open.length, 'a layer listed twice as open')
  assert.deepEqual(open, config.filter((k) => open.includes(k)), 'the open layers are not in the order of the data')
  for (const k of closedKeys) assert.ok(typeof closed[k] === 'string' && closed[k].length > 0, `${k} has no reason`)

  // The design's list (new-places.md 3.3): 18 open; closed the two artists, land art, writers, listed buildings, bench marks,
  // memorial benches and the three layers that hold only the Milestone Society's records.
  assert.equal(open.length, 18)
  assert.deepEqual([...closedKeys].sort(), ['benches', 'benchmarks', 'boundarystones', 'goldsworthy', 'gormley', 'hillforts', 'landart', 'listed', 'tollhouses', 'waysidecrosses', 'writers'])

  // The proposal fixtures: every valid case uses an open layer (or none), and each closed layer has a refusal.
  const fx = readJson('core/fixtures/places/proposals.json')
  for (const c of fx.valid) {
    const layer = 'layer' in c.change ? c.change.layer : fx.base.layer
    if (layer !== null) assert.ok(open.includes(layer), `${c.name}: ${layer} is not open`)
  }
  const refused = fx.invalid.filter((c) => c.reason === 'layer_closed').map((c) => c.change.layer)
  for (const k of closedKeys) assert.ok(refused.includes(k), `no invalid case refuses the closed layer ${k}`)
})
