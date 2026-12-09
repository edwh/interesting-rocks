#!/usr/bin/env node
// Derives fixture v2 from fixture v1 by core/fixtures/places/v2/changes.json (data.md section 5), so the update tests
// have a release that differs from v1 in exactly the ways section 7.4 lists. It writes data/, roles.json,
// scripts/layers/id-aliases.json and scripts/app/data-revision.txt into core/fixtures/places/v2.
// `--check` writes nothing and exits 1 when the committed v2 differs from what this would produce (CI runs it).
//
//   node scripts/app/lib/make-v2.mjs [--check]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { canonicalJson } from './build.mjs'
import { readFixtureRepo, renderFixtureRepo } from './fixture-io.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const V1 = path.join(ROOT, 'core/fixtures/places/v1')
const V2 = path.join(ROOT, 'core/fixtures/places/v2')

/** The files v2 consists of, as a Map of relative path to text, made from v1 and the change list. */
export function makeV2(v1Dir = V1, changesFile = path.join(V2, 'changes.json')) {
  const { layers, records } = readFixtureRepo(v1Dir)
  const v1Roles = JSON.parse(fs.readFileSync(path.join(v1Dir, 'roles.json'), 'utf8'))
  const { changes } = JSON.parse(fs.readFileSync(changesFile, 'utf8'))
  const roles = {}
  const aliases = {}

  // v1 roles only name a layer and an id, or a name when there is no id: the real id is made up by the build
  const find = (role) => {
    const r = v1Roles[role]
    if (!r) throw new Error(`v1 has no role ${role}`)
    for (const [k, list] of records) {
      const i = list.findIndex((x) => (x.id ?? null) === r.id || (r.id === null && x.name === r.name))
      if (i >= 0 && k.startsWith(`${r.layer}-`)) return { key: k, list, i, rec: list[i], layer: r.layer, tier: Number(k.split('-').pop()) }
    }
    throw new Error(`role ${role}: ${r.layer}/${r.id} is not in v1`)
  }
  const note = (role, layer, rec) => {
    roles[role] = { id: rec.id, layer, name: rec.name }
  }
  const strip = (rec) => {
    const c = JSON.parse(JSON.stringify(rec))
    delete c.photos
    delete c.seen
    delete c.seenBy
    return c
  }
  const shifted = (ll, dLat5) => [Math.round(ll[0] * 1e5 + dLat5) / 1e5, ll[1]]
  const removals = []

  for (const c of changes) {
    switch (c.op) {
      case 'remove': {
        const f = find(c.of)
        note(c.role, f.layer, f.rec)
        removals.push(f.rec)
        if (c.twin) {
          const t = find(c.twin.of)
          note(c.twin.role, t.layer, t.rec)
        }
        break
      }
      case 'add': {
        const f = find(c.like)
        const rec = strip(f.rec)
        rec.id = c.id
        rec.ll = shifted(rec.ll, c.dLat5)
        records.get(f.key).push(rec)
        note(c.role, f.layer, rec)
        break
      }
      case 'move': {
        const f = find(c.of)
        f.rec.ll = shifted(f.rec.ll, c.dLat5)
        note(c.role, f.layer, f.rec)
        break
      }
      case 'rename': {
        const f = find(c.of)
        f.rec.name = `${f.rec.name}${c.suffix}`
        note(c.role, f.layer, f.rec)
        break
      }
      case 'reuse': {
        const f = find(c.of)
        const original = strip(f.rec)
        original.id = c.original.id
        records.get(f.key).push(original)
        f.rec.name = c.name
        f.rec.ll = shifted(f.rec.ll, c.dLat5)
        note(c.role, f.layer, f.rec)
        note(c.original.role, f.layer, original)
        break
      }
      case 'layerMove': {
        const f = find(c.of)
        const moved = JSON.parse(JSON.stringify(f.rec))
        note(c.role, f.layer, f.rec)
        moved.id = c.newId
        if ('cat' in moved) moved.cat = c.to.layer
        removals.push(f.rec)
        records.get(`${c.to.layer}-${f.tier}`).push(moved)
        note(c.to.role, c.to.layer, moved)
        aliases[f.rec.id] = c.newId
        break
      }
      case 'addNew': {
        records.get(`${c.layer}-${c.record.tier}`).push(JSON.parse(JSON.stringify(c.record)))
        note(c.role, c.layer, c.record)
        break
      }
      default:
        throw new Error(`unknown change ${c.op}`)
    }
  }
  for (const [k, list] of records) records.set(k, list.filter((r) => !removals.includes(r)))

  const files = renderFixtureRepo({ layers, records })
  files.set('roles.json', canonicalJson(roles))
  files.set('scripts/layers/id-aliases.json', canonicalJson(aliases))
  files.set('scripts/app/data-revision.txt', '1\n')
  return files
}

function committed(dir) {
  const out = new Map()
  const walk = (d, base) => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      const rel = base ? `${base}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(d, e.name), rel)
      else out.set(rel, fs.readFileSync(path.join(d, e.name), 'utf8'))
    }
  }
  for (const sub of ['data', 'scripts']) walk(path.join(dir, sub), sub)
  if (fs.existsSync(path.join(dir, 'roles.json'))) out.set('roles.json', fs.readFileSync(path.join(dir, 'roles.json'), 'utf8'))
  return out
}

/** The paths where the committed v2 and the derived one differ. */
export function differences(derived, dir = V2) {
  const have = committed(dir)
  const bad = []
  for (const [f, text] of derived) if (have.get(f) !== text) bad.push(f)
  for (const f of have.keys()) if (!derived.has(f)) bad.push(f)
  return bad.sort()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { check } = parseArgs({ options: { check: { type: 'boolean' } } }).values
  const derived = makeV2()
  if (check) {
    const bad = differences(derived)
    if (bad.length) {
      console.error(`fixture v2 is not what make-v2 produces: ${bad.join(', ')}`)
      process.exit(1)
    }
    console.log('fixture v2 is current')
  } else {
    for (const sub of ['data', 'scripts']) fs.rmSync(path.join(V2, sub), { recursive: true, force: true })
    for (const [f, text] of derived) {
      fs.mkdirSync(path.dirname(path.join(V2, f)), { recursive: true })
      fs.writeFileSync(path.join(V2, f), text)
    }
    console.log(`wrote ${derived.size} files to ${V2}`)
  }
}
