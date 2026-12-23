// How scripts/layers/milestones-society/fetch.py turns a row of the Society's spreadsheets into a record. The rows here
// are made up: the Society's own data is never committed (scripts/app/society-guard.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const FETCH = join(dirname(fileURLToPath(import.meta.url)), '..', 'milestones-society', 'fetch.py')

// Runs CODE with the script loaded as `f` (without running it) and returns what CODE prints as JSON.
function py (code, input) {
  const harness = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('fetch', ${JSON.stringify(FETCH)})
f = importlib.util.module_from_spec(spec); spec.loader.exec_module(f)
data = json.load(sys.stdin)
${code}
`
  const r = spawnSync('python3', ['-I', '-c', harness], { encoding: 'utf8', input: JSON.stringify(input ?? null), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

const BLANK = { id: '', status: '', grade: '', last: '', road: '', lat: '', lon: '', county: '', parish: '', location: '', position: '', type: '', canal: '', photo1: '', photo2: '', photo3: '' }
const row = (o) => ({ ...BLANK, id: 'XX_TEST01', lat: '53.5', lon: '-2.1', ...o })
// record(row, dataset code, default kind, kinds by type) for each row, with the revision date fixed.
const records = (rows, code = '', kind = 'Milestone', kinds = { milestone: 'Milestone', 'guide stone': 'Guide stone' }) =>
  py(`print(json.dumps([f.record(d, ${JSON.stringify(code)}, ${JSON.stringify(kind)}, data['kinds'], '2026-11-17') for d in data['rows']]))`, { rows, kinds })

test('MSS-FETCH-01 the name comes from the road, canal or street, and the place line from the parish and county', () => {
  const [byRoad, byStreet, byParish, byCanal] = records([
    row({ road: 'A56', parish: 'MICKLE TRAFFORD', county: 'Cheshire' }),
    row({ location: 'Station Road, near the bridge', parish: 'Sawley', county: 'Lancashire' }),
    row({ parish: 'BOLTON BY BOWLAND', county: 'Yorkshire (West Riding)' }),
    row({ canal: 'Bolton and Bury Canal', road: 'A6' }),
  ])
  assert.equal(byRoad.name, 'Milestone, A56')
  assert.equal(byRoad.place, 'Mickle Trafford, Cheshire')
  assert.equal(byStreet.name, 'Milestone, Station Road')
  assert.equal(byStreet.place, 'Sawley, Lancashire')
  assert.equal(byParish.name, 'Milestone, Bolton by Bowland', 'a parish in capitals is written in ordinary case')
  assert.equal(byParish.place, 'Yorkshire (West Riding)', 'the parish is not repeated in the place line when it names the record')
  assert.equal(byCanal.name, 'Milestone, Bolton and Bury Canal', 'a canal comes before a road')
})

test('MSS-FETCH-02 a position relative to something, the record\'s own type, a county code or a bad road number name nothing', () => {
  const recs = records([
    row({ location: '10m NE of porch', parish: 'Ashby' }),
    row({ location: '0.7 N of Sawley', parish: 'Ashby' }),
    row({ location: 'opposite the church', parish: 'Ashby' }),
    row({ location: 'Milestone', parish: 'Ashby' }),
    row({ road: 'Old turnpike', parish: 'Ashby', county: 'YW' }),
  ])
  for (const r of recs) assert.equal(r.name, 'Milestone, Ashby')
  assert.equal(recs[4].place, '', 'a county code is dropped, and the parish names the record so is not repeated')
})

test('MSS-FETCH-03 ids, kinds, photos, grades, dates and lost stones', () => {
  const [plain, fingerpost] = records([
    row({ id: 'CH_CHWA03', type: 'Guide Stone', photo2: 'http://geograph.org.uk/photo/5572557?x=1', grade: 'Grade II*', last: '1970', status: 'Stolen' }),
    row({ id: 'AG_NN0521V' }),
  ], '')
  assert.equal(plain.id, 'mss CH_CHWA03')
  assert.equal(plain.kind, 'Guide stone')
  assert.equal(plain.url, 'https://www.geograph.org.uk/photo/5572557')
  assert.equal(plain.grade, 'II*')
  assert.equal(plain.tier, 1)
  assert.equal(plain.note, 'Last recorded by the Milestone Society in 1970.')
  assert.equal(plain.access, 'gone')
  assert.equal(plain.revised, '2026-11-17')
  assert.equal(fingerpost.tier, 2, 'no photo and no grade')
  assert.equal(fingerpost.access, undefined)
  const [coded] = records([row({ id: 'AG_NN0521V', type: 'Village Sign' })], 'fp', 'Fingerpost', { 'finger post': 'Fingerpost', 'village sign': 'Village sign' })
  assert.equal(coded.id, 'mss fp/AG_NN0521V')
  assert.equal(coded.kind, 'Village sign')
})

test('MSS-FETCH-04 rows that are not shown: no id, no position, outside the map, or excluded by the Society', () => {
  assert.deepEqual(records([
    row({ id: '' }),
    row({ lat: 'n/a' }),
    row({ lat: '49.45', lon: '-2.55' }), // Guernsey
    row({ status: 'Excluded' }),
  ]), [null, null, null, null])
})

test('MSS-FETCH-05 the small helpers', () => {
  const out = py(`print(json.dumps({
  'proper': [f.proper(s) for s in ['BOLTON BY BOWLAND', 'STOKE-ON-TRENT', 'Ashby', 'ELY', '']],
  'tidy': [f.tidy(s) for s in ['  a,  b ;', '0', 'nk', 'n/a', None]],
  'grade': [f.listed_grade(*t) for t in [['II'], ['', 'Listed Grade I'], ['Grade IV'], ['']]],
  'geograph': [f.geograph_page(*t) for t in [['', 'https://www.geograph.org.uk/photo/12'], ['https://example.org/photo/1'], []]],
}))`)
  assert.deepEqual(out.proper, ['Bolton by Bowland', 'Stoke-on-Trent', 'Ashby', 'ELY', ''])
  assert.deepEqual(out.tidy, ['a, b', '', '', '', ''])
  assert.deepEqual(out.grade, ['II', 'I', null, null])
  assert.deepEqual(out.geograph, ['https://www.geograph.org.uk/photo/12', null, null])
})

test('MSS-FETCH-06 every file name the script knows is matched by exactly one dataset', () => {
  const names = ['MSS_Kml_Milestones_North_2026.ods', 'Milestones_Ireland_2025.ods', 'MSS_Kml_Fingerposts_2026.ods', 'MSS_Kml_Canals_2026.ods',
    'MSS_Kml_AASigns_2026.ods', 'MSS_Kml_Modern_Waymarkers_2026.ods', 'MSS_Kml_Boundary_Markers_2026.ods', 'MSS_Kml_Crosses_2026.ods', 'MSS_Kml_Tollhouses_2026.ods']
  const out = py(`import re
print(json.dumps([[d[1] for d in f.DATASETS if re.match(d[0], n)] for n in data] + [[d[1] for d in f.DATASETS if re.match(d[0], 'MSS_Kml_Bridges_2026.ods')]]))`, names)
  assert.deepEqual(out, [[''], ['ie'], ['fp'], ['cn'], ['aa'], ['mw'], ['bm'], ['cr'], ['th'], []])
})
