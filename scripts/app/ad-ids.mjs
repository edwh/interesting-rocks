#!/usr/bin/env node
// The AdMob ids a release build is given (decision I-38, docs/app/ads-release.md). A release carries Google's
// advertising kit only when both are set in its environment:
//   IR_ADMOB_APP_ID     the app's AdMob application id, ca-app-pub-<16 digits>~<10 digits>, put in the manifest
//                       (mobile/android/app/build.gradle)
//   IR_ADMOB_BANNER_ID  the banner unit the slot asks for, ca-app-pub-<16 digits>/<10 digits>, put in the web build
//                       (mobile/build-info.mjs)
// Neither set: a release with no advertising kit at all. One without the other, a malformed id, ids of two publishers
// or Google's sample ids: refused. No id is ever in the repository; Google's public sample ids (which can only ever show
// test adverts) are named here only to refuse them in a release. The ids themselves are never printed.
//
//   node scripts/app/ad-ids.mjs      exit 0 and which kind of release it is; exit 1 and one line per problem
import { fileURLToPath } from 'node:url'

/**
 * Google's published sample ids (https://developers.google.com/admob/android/test-ads, read 9 December 2026). A debug
 * build uses them. The banner is the anchored adaptive one, because the slot asks for an adaptive banner (the
 * fixed-size sample, .../6300978111, is for fixed sizes).
 */
export const SAMPLE_APP_ID = 'ca-app-pub-3940256099942544~3347511713'
export const SAMPLE_BANNER_ID = 'ca-app-pub-3940256099942544/9214589741'
/** The publisher of every one of Google's sample ids, on Android and iOS alike: no release may name it. */
export const SAMPLE_PUBLISHER = '3940256099942544'

export const APP_RE = /^ca-app-pub-(\d{16})~\d{10}$/
export const UNIT_RE = /^ca-app-pub-(\d{16})\/\d{10}$/

/** Whether a release given this environment carries the kit, and what is wrong with the ids. */
export function checkAdIds(env = process.env) {
  const app = (env.IR_ADMOB_APP_ID ?? '').trim()
  const unit = (env.IR_ADMOB_BANNER_ID ?? '').trim()
  if (app === '' && unit === '') return { on: false, problems: [] }
  const problems = []
  if (app === '' || unit === '') {
    problems.push('IR_ADMOB_APP_ID and IR_ADMOB_BANNER_ID go together: set both or neither')
    return { on: false, problems }
  }
  const a = APP_RE.exec(app)
  const u = UNIT_RE.exec(unit)
  if (!a) problems.push('IR_ADMOB_APP_ID is not an AdMob application id (ca-app-pub-<16 digits>~<10 digits>)')
  if (!u) problems.push('IR_ADMOB_BANNER_ID is not an AdMob ad unit id (ca-app-pub-<16 digits>/<10 digits>)')
  if (a?.[1] === SAMPLE_PUBLISHER || u?.[1] === SAMPLE_PUBLISHER) problems.push("a release must not carry Google's sample ids")
  else if (a && u && a[1] !== u[1]) problems.push('IR_ADMOB_APP_ID and IR_ADMOB_BANNER_ID are of different publishers')
  return { on: problems.length === 0, problems }
}

function main() {
  const { on, problems } = checkAdIds()
  for (const p of problems) console.log(`PROBLEM: ${p}`)
  if (problems.length > 0) return 1
  console.log(on ? 'adverts: a release with the advertising kit (both AdMob ids set)' : 'adverts: a release with no advertising kit (no AdMob ids set)')
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main())
