// ST-ADIDS-nn: the AdMob ids a release is given (decision I-38, docs/app/ads-release.md). Only Google's published
// sample ids and made-up strings appear here: no real id exists for this app yet, and none is ever committed.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { SAMPLE_APP_ID, SAMPLE_BANNER_ID, checkAdIds } from './ad-ids.mjs'
import { readBuildInfo } from '../../mobile/build-info.mjs'

const SCRIPT = fileURLToPath(new URL('./ad-ids.mjs', import.meta.url))
// Well formed, of one made-up publisher (sixteen 7s) and of another (sixteen 8s): shapes only, not ids of anyone's.
const APP = `ca-app-pub-${'7'.repeat(16)}~${'1'.repeat(10)}`
const UNIT = `ca-app-pub-${'7'.repeat(16)}/${'2'.repeat(10)}`
const OTHER_UNIT = `ca-app-pub-${'8'.repeat(16)}/${'2'.repeat(10)}`

test('ST-ADIDS-01 neither id: a release without adverts, with no problem [REQ-18]', () => {
  assert.deepEqual(checkAdIds({}), { on: false, problems: [] })
  assert.deepEqual(checkAdIds({ IR_ADMOB_APP_ID: ' ', IR_ADMOB_BANNER_ID: '' }), { on: false, problems: [] })
})

test('ST-ADIDS-02 both ids, well formed and of one publisher: a release with adverts [REQ-18]', () => {
  assert.deepEqual(checkAdIds({ IR_ADMOB_APP_ID: APP, IR_ADMOB_BANNER_ID: ` ${UNIT} ` }), { on: true, problems: [] })
})

test('ST-ADIDS-03 one id without the other is refused, either way round [REQ-18]', () => {
  assert.match(checkAdIds({ IR_ADMOB_APP_ID: APP }).problems.join('\n'), /both or neither/)
  assert.match(checkAdIds({ IR_ADMOB_BANNER_ID: UNIT }).problems.join('\n'), /both or neither/)
})

test('ST-ADIDS-04 the wrong shape, the two swapped, two publishers and Google\'s sample ids are each refused [REQ-18]', () => {
  assert.match(checkAdIds({ IR_ADMOB_APP_ID: 'ca-app-pub-1~2', IR_ADMOB_BANNER_ID: UNIT }).problems.join('\n'), /IR_ADMOB_APP_ID is not an AdMob application id/)
  assert.match(checkAdIds({ IR_ADMOB_APP_ID: UNIT, IR_ADMOB_BANNER_ID: APP }).problems.join('\n'), /IR_ADMOB_BANNER_ID is not an AdMob ad unit id/)
  assert.match(checkAdIds({ IR_ADMOB_APP_ID: APP, IR_ADMOB_BANNER_ID: OTHER_UNIT }).problems.join('\n'), /different publishers/)
  assert.match(checkAdIds({ IR_ADMOB_APP_ID: SAMPLE_APP_ID, IR_ADMOB_BANNER_ID: SAMPLE_BANNER_ID }).problems.join('\n'), /sample/)
  // any of Google's sample ids, the fixed-size banner and the iOS ones included, with a real id of the other kind
  for (const sample of ['ca-app-pub-3940256099942544/6300978111', 'ca-app-pub-3940256099942544/2435281174']) {
    assert.match(checkAdIds({ IR_ADMOB_APP_ID: APP, IR_ADMOB_BANNER_ID: sample }).problems.join('\n'), /sample/)
  }
  assert.match(checkAdIds({ IR_ADMOB_APP_ID: 'ca-app-pub-3940256099942544~1458002511', IR_ADMOB_BANNER_ID: UNIT }).problems.join('\n'), /sample/)
  assert.equal(checkAdIds({ IR_ADMOB_APP_ID: APP, IR_ADMOB_BANNER_ID: OTHER_UNIT }).on, false)
})

test('ST-ADIDS-05 the command says which kind of release it is, and stops on a problem [REQ-18]', () => {
  const run = (env) => spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })
  const off = run({})
  assert.equal(off.status, 0)
  assert.match(off.stdout, /no advertising kit/)
  const on = run({ IR_ADMOB_APP_ID: APP, IR_ADMOB_BANNER_ID: UNIT })
  assert.equal(on.status, 0)
  assert.match(on.stdout, /with the advertising kit/)
  assert.doesNotMatch(on.stdout, /7777/, 'the ids are not printed')
  const bad = run({ IR_ADMOB_APP_ID: APP })
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /PROBLEM: .*both or neither/)
})

test('ST-ADIDS-06 the banner unit the web build asks for: a release only the one given (none without it), every other build only Google\'s test unit [REQ-18]', () => {
  assert.equal(readBuildInfo({ IR_BUILD: 'release' }).adBannerUnit, '')
  assert.equal(readBuildInfo({ IR_BUILD: 'release', IR_ADMOB_BANNER_ID: ` ${UNIT} ` }).adBannerUnit, UNIT)
  assert.equal(readBuildInfo({ IR_BUILD: 'debug', IR_ADMOB_BANNER_ID: UNIT }).adBannerUnit, SAMPLE_BANNER_ID)
  assert.equal(readBuildInfo({ IR_BUILD: 'e2e' }).adBannerUnit, SAMPLE_BANNER_ID)
  assert.equal(readBuildInfo({}).adBannerUnit, SAMPLE_BANNER_ID)
})

test('ST-ADIDS-07 a debug build asks for Google\'s anchored adaptive test banner, the kind the slot asks for, not the fixed-size one [REQ-18]', () => {
  assert.equal(SAMPLE_BANNER_ID, 'ca-app-pub-3940256099942544/9214589741')
})
