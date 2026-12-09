// OpenStreetMap through the command line: Geofabrik is a local stand-in server, and the fixture repository has
// stand-ins for scripts/osm/fetch-extract.sh and osm_extract.py. A run that downloads a newer extract deletes it at
// the end and keeps the index (review F15). A job that looks elements up by id (sculpture) uses the run's extract,
// else the shared one in scripts/work/raw/osm, and asks Overpass only when there is neither (review F16).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { makeRepo, setCommands, cliAsync, toolDir, report, rec } from './fixtures/repo.mjs'

const PBF = 'united-kingdom-latest.osm.pbf'
const run = (f, args, env) => new Promise((resolve) => {
  const c = cliAsync(f, args, env)
  let out = ''
  c.stdout.on('data', (d) => { out += d })
  c.stderr.on('data', (d) => { out += d })
  c.on('close', (code) => resolve({ code, out }))
})

async function setup() {
  const server = http.createServer((req, res) => res.end(`abc123  ${PBF}\n`))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const f = makeRepo({ keys: { stones: [rec(1), rec(2)], sculpt: [rec(50, { name: 'Iron Man' })] } })
  fs.mkdirSync(path.join(f.repo, 'scripts', 'osm'), { recursive: true })
  fs.writeFileSync(path.join(f.repo, 'scripts', 'osm', 'fetch-extract.sh'), `d="$1"; printf PBF > "$d/${PBF}"; echo "abc123  ${PBF}" > "$d/${PBF}.md5"\n`)
  fs.writeFileSync(path.join(f.repo, 'scripts', 'osm', 'osm_extract.py'), `import os, json
d = os.environ['OSM_EXTRACT_DIR']
md5 = open(os.path.join(d, '${PBF}.md5')).read().split()[0]
open(os.path.join(d, 'poi.jsonl'), 'w').write('{}\\n')
open(os.path.join(d, 'poi.osm.pbf'), 'w').write('x')
json.dump({'md5': md5, 'data_as_of': '2026-12-08T21:21:21Z'}, open(os.path.join(d, 'poi.meta.json'), 'w'))
`)
  // The sculpture-like job notes what it was given: OSM_SOURCE, and the files in the copy's OSM folder.
  const seen = path.join(f.up, 'sculpt-seen.txt')
  const sculpt = `node scripts/fetchers/fetch.mjs sculpt && (echo "OSM_SOURCE=$OSM_SOURCE"; ls scripts/work/raw/osm) > ${seen}`
  f.settings = {
    osm: { url: `http://127.0.0.1:${server.address().port}/${PBF}`, sharedDir: 'scripts/work/raw/osm', intervalDays: 7, extractGB: 0 }, minFreeGB: 0,
    jobs: [{ name: 'stones', commands: ['node scripts/fetchers/fetch.mjs stones'], writes: ['stones'], osm: true, intervalDays: 7 },
      { name: 'sculpt', commands: [sculpt], writes: ['sculpt'], osm: true, needsFullExtract: true, intervalDays: 7 }],
  }
  setCommands(f, { sculpt })
  return { f, server, seen: () => fs.readFileSync(seen, 'utf8') }
}

test('a run that downloads a newer extract deletes it at the end and keeps the index; the id look-ups use it', async () => {
  const { f, server, seen } = await setup()
  try {
    const r = await run(f, ['run', '--no-judge'])
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, /OpenStreetMap: refreshed/)
    const osm = path.join(toolDir(f), 'osm')
    assert.ok(fs.existsSync(path.join(osm, 'poi.meta.json')), 'the index is kept')
    assert.ok(!fs.existsSync(path.join(osm, PBF)), 'the extract is deleted')
    assert.match(seen(), /^OSM_SOURCE=$/m)
    assert.match(seen(), new RegExp(PBF.replace(/\./g, '\\.')))
  } finally { server.close() }
})

test('with no extract of its own, a job looking elements up by id uses the shared extract, and asks Overpass only when there is none', async () => {
  const { f, server, seen } = await setup()
  try {
    assert.equal((await run(f, ['run', '--no-judge'])).code, 0)
    // The next day Geofabrik has nothing newer: this run has no extract. There is no shared one either.
    const r2 = await run(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: '2026-12-10T03:00:00.000Z' })
    assert.equal(r2.code, 0, r2.out)
    assert.match(r2.out, /OpenStreetMap: unchanged/)
    assert.match(seen(), /^OSM_SOURCE=overpass$/m)
    assert.ok(report(f).run.notes.some((n) => /sculpt: OpenStreetMap elements looked up by id through Overpass/.test(n)))
    // With a shared extract (of any age) it is linked into the copy, never copied or deleted.
    const shared = path.join(f.repo, 'scripts', 'work', 'raw', 'osm')
    fs.mkdirSync(shared, { recursive: true })
    fs.writeFileSync(path.join(shared, PBF), 'OLDER PBF')
    const r3 = await run(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: '2026-12-11T03:00:00.000Z' })
    assert.equal(r3.code, 0, r3.out)
    assert.match(seen(), /^OSM_SOURCE=$/m)
    assert.match(seen(), new RegExp(PBF.replace(/\./g, '\\.')))
    assert.ok(report(f).run.notes.some((n) => /sculpt: OpenStreetMap elements looked up by id in the shared extract/.test(n)))
    assert.equal(fs.readFileSync(path.join(shared, PBF), 'utf8'), 'OLDER PBF', 'the shared extract is left as it was')
    assert.ok(!fs.existsSync(path.join(toolDir(f), 'osm', PBF)), 'and no copy of it is kept')
  } finally { server.close() }
})
