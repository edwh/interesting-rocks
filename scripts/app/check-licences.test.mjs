// Tests of the licence check (architecture.md section 12, D-ARCH-28; decisions.md I-14) and of the collector that
// makes the app's third-party list from the client bundle. Every bad case must fail; the trees are held in memory.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { ALLOWED, ANDROID_PATH, OWN, TERMS, checkAndroid, checkAndroidInList, checkDevTree, checkShipped, licenceAllowed, licenceForbidden } from './check-licences.mjs'
import { collectLicences, licenceFileText, licenceOf, moduleFile } from '../../mobile/modules/licences/collect.mjs'
import { androidRows, coverage, parseGradleDependencies } from '../../mobile/modules/licences/android.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const MIT_TEXT = 'MIT License\n\nPermission is hereby granted...'
function shipped(packages, texts = { aaa: MIT_TEXT }) {
  return { packages, texts }
}
function pkg(name, licence, textId = 'aaa') {
  return { name, version: '1.0.0', licence, homepage: `https://example.org/${name}`, textId }
}

test('ST-LIC-01 a shipped list inside the allow-list, every package with its text, passes [REQ-01][REQ-13]', () => {
  const file = shipped(ALLOWED.map((l) => pkg(`p-${l}`, l)))
  assert.deepEqual(checkShipped(file), [])
  assert.deepEqual(ALLOWED, [
    'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'BlueOak-1.0.0', 'OFL-1.1',
  ])
  // A choice with one allowed side is fine; both sides of an AND must be allowed.
  assert.deepEqual(checkShipped(shipped([pkg('a', '(MIT OR GPL-3.0-or-later)'), pkg('b', 'MIT AND ISC')])), [])
})

test('ST-LIC-02 a shipped package outside the allow-list, or with none, fails [REQ-01][REQ-13]', () => {
  for (const bad of ['MPL-2.0', 'GPL-3.0-only', 'CC-BY-4.0', '(MIT AND Zlib)', 'UNLICENSED', '', 'SEE LICENSE IN LICENSE.txt']) {
    const problems = checkShipped(shipped([pkg('ok', 'MIT'), pkg('bad', bad)]))
    assert.equal(problems.length, 1, `${bad} should fail once`)
    assert.match(problems[0], /^bad@1\.0\.0 /)
  }
})

test('ST-LIC-03 a shipped package without its licence text fails [REQ-01][REQ-13]', () => {
  assert.equal(checkShipped(shipped([pkg('a', 'MIT', '')])).length, 1)
  assert.equal(checkShipped(shipped([pkg('a', 'MIT', 'nope')])).length, 1)
  assert.equal(checkShipped(shipped([pkg('a', 'MIT')], { aaa: '  \n' })).length, 1)
  assert.match(checkShipped(shipped([pkg('a', 'MIT', '')]))[0], /no licence text/)
})

function lock(entries) {
  return { lockfileVersion: 3, packages: { '': { name: 'app' }, ...entries } }
}

test('ST-LIC-04 a build-only package under GPL, AGPL, SSPL, UNLICENSED or a commercial licence fails even with an exception [REQ-01]', () => {
  const exceptions = [
    { name: 'g', licence: 'GPL-2.0', reason: 'x' },
    { name: 'a', licence: 'AGPL-3.0-only', reason: 'x' },
  ]
  for (const bad of ['GPL-2.0', 'AGPL-3.0-only', 'LGPL-2.1', 'SSPL-1.0', 'UNLICENSED', 'Commercial', '(GPL-2.0 AND MIT)']) {
    assert.equal(licenceForbidden(bad), true, bad)
    const problems = checkDevTree(lock({ 'node_modules/g': { version: '1.0.0', dev: true, license: bad } }), new Set(), exceptions)
    assert.equal(problems.length, 1, bad)
    assert.match(problems[0], /never allowed/)
  }
  // A choice with a permissive side is not forbidden, and needs no exception.
  assert.equal(licenceForbidden('(BSD-3-Clause OR GPL-2.0)'), false)
  assert.deepEqual(checkDevTree(lock({ 'node_modules/f': { version: '1', license: '(BSD-3-Clause OR GPL-2.0)' } }), new Set(), []), [])
})

test('ST-LIC-05 another build-only licence fails until it is named in the exceptions with a reason [REQ-01]', () => {
  const tree = lock({
    'node_modules/lightningcss': { version: '1.30.0', license: 'MPL-2.0' },
    'node_modules/lightningcss-linux-x64-gnu': { version: '1.30.0', license: 'MPL-2.0', optional: true },
    'node_modules/vite/node_modules/esbuild': { version: '0.25.0', license: 'MIT' },
    'node_modules/nolicence': { version: '1.0.0' },
    'plugins/stray': { version: '0.1.0', extraneous: true, license: 'AGPL-3.0-only' },
    'node_modules/ir-data': { resolved: 'plugins/ir-data', link: true },
    'node_modules/shipped-thing': { version: '1.0.0', license: 'MPL-2.0' },
  })
  const without = checkDevTree(tree, new Set(['shipped-thing']), [])
  assert.deepEqual(without.map((p) => p.split(' ')[0]).sort(), ['lightningcss-linux-x64-gnu@1.30.0', 'lightningcss@1.30.0', 'nolicence@1.0.0'])
  const withExceptions = checkDevTree(tree, new Set(['shipped-thing']), [
    { name: 'lightningcss*', licence: 'MPL-2.0', reason: 'CSS minifier used at build time only' },
    { name: 'nolicence', licence: '', reason: 'build-time helper with no licence field' },
  ])
  assert.deepEqual(withExceptions, [])
  // An exception without a reason, or for another licence, does not count.
  assert.equal(checkDevTree(tree, new Set(['shipped-thing']), [{ name: 'lightningcss*', licence: 'MPL-2.0', reason: '' }, { name: 'nolicence', licence: '', reason: 'r' }]).length, 2)
  assert.equal(checkDevTree(tree, new Set(['shipped-thing']), [{ name: 'lightningcss*', licence: 'Zlib', reason: 'r' }, { name: 'nolicence', licence: '', reason: 'r' }]).length, 2)
})

test('ST-LIC-06 licence expressions: OR needs one allowed side, AND needs all, parentheses and WITH are read [REQ-01]', () => {
  assert.equal(licenceAllowed('MIT'), true)
  assert.equal(licenceAllowed('(MIT OR CC0-1.0)'), true)
  assert.equal(licenceAllowed('MPL-2.0 OR (MIT AND ISC)'), true)
  assert.equal(licenceAllowed('MPL-2.0 OR (MIT AND Zlib)'), false)
  assert.equal(licenceAllowed('Apache-2.0 WITH LLVM-exception'), true)
  assert.equal(licenceAllowed('(MIT'), false)
  assert.equal(licenceAllowed(''), false)
})

// A small package tree held in memory for the collector.
function tree(files) {
  const norm = (p) => p.replace(/\\/g, '/')
  return {
    readFile: (p) => files[norm(p)] ?? null,
    listDir: (d) => {
      const pre = `${norm(d)}/`
      return [...new Set(Object.keys(files).filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length).split('/')[0]))]
    },
  }
}

const APP = '/w/mobile'
const files = {
  [`${APP}/package.json`]: JSON.stringify({ name: 'interesting-rocks-mobile', version: '0.1.0', license: 'MIT' }),
  [`${APP}/node_modules/vue/package.json`]: JSON.stringify({ name: 'vue', version: '3.5.44', license: 'MIT', homepage: 'https://vuejs.org/' }),
  [`${APP}/node_modules/vue/LICENSE`]: MIT_TEXT,
  [`${APP}/node_modules/vue/dist/package.json`]: JSON.stringify({ type: 'module' }),
  [`${APP}/node_modules/@vue/shared/package.json`]: JSON.stringify({ name: '@vue/shared', version: '3.5.44', license: 'MIT', repository: { url: 'git+https://github.com/vuejs/core.git' } }),
  [`${APP}/node_modules/@vue/shared/LICENSE`]: MIT_TEXT,
  [`${APP}/node_modules/a/node_modules/b/package.json`]: JSON.stringify({ name: 'b', version: '2.0.0', licenses: [{ type: 'BSD-3-Clause' }] }),
  [`${APP}/node_modules/a/node_modules/b/LICENCE.md`]: 'BSD text',
  [`${APP}/node_modules/nolic/package.json`]: JSON.stringify({ name: 'nolic', version: '1.0.0', license: 'ISC' }),
  [`${APP}/plugins/ir-data/package.json`]: JSON.stringify({ name: 'ir-data', version: '0.1.0', license: 'MIT' }),
  [`${APP}/plugins/ir-data/LICENSE`]: 'Our MIT text',
}

test('ST-LIC-07 the collector maps bundle module ids to packages, nearest named package.json first, with texts de-duplicated [REQ-13]', () => {
  const ids = [
    `${APP}/node_modules/vue/dist/vue.runtime.esm-bundler.js`,
    `${APP}/node_modules/vue/dist/vue.runtime.esm-bundler.js?v=123`,
    `${APP}/node_modules/@vue/shared/dist/shared.esm-bundler.js`,
    `${APP}/node_modules/a/node_modules/b/index.js`,
    `${APP}/app/pages/index.vue`,
    `${APP}/app/pages/index.vue?vue&type=style&index=0&lang.css`,
    '\0plugin-vue:export-helper',
    'virtual:nuxt:something',
    `${APP}/plugins/ir-data/dist/esm/index.js`,
  ]
  const r = collectLicences(ids, tree(files), {
    exclude: ['interesting-rocks-mobile'],
    extra: [{ name: 'Newsreader', version: '5.3.1', licence: 'OFL-1.1', homepage: 'https://fonts.example/', text: 'OFL text' }],
  })
  assert.deepEqual(
    r.packages.map((p) => [p.name, p.version, p.licence]),
    [
      ['@vue/shared', '3.5.44', 'MIT'],
      ['b', '2.0.0', 'BSD-3-Clause'],
      ['ir-data', '0.1.0', 'MIT'],
      ['Newsreader', '5.3.1', 'OFL-1.1'],
      ['vue', '3.5.44', 'MIT'],
    ],
  )
  const vue = r.packages.find((p) => p.name === 'vue')
  const shared = r.packages.find((p) => p.name === '@vue/shared')
  assert.equal(vue.textId, shared.textId, 'one text for the same licence file')
  assert.equal(r.texts[vue.textId], MIT_TEXT)
  assert.equal(Object.keys(r.texts).length, 4)
  assert.equal(vue.homepage, 'https://vuejs.org/')
  assert.equal(shared.homepage, 'https://github.com/vuejs/core')
  assert.deepEqual(r.problems, [])
  assert.deepEqual(checkShipped(r), [])
})

test('ST-LIC-08 the collector names a package with no licence file, and the check fails on it [REQ-13]', () => {
  const r = collectLicences([`${APP}/node_modules/nolic/index.js`], tree(files), {})
  assert.deepEqual(r.problems, ['nolic@1.0.0 has no licence text'])
  assert.equal(checkShipped(r).length, 1)
  assert.equal(moduleFile('relative/path.js'), null)
  assert.equal(licenceOf({ license: { type: 'MIT' } }), 'MIT')
  assert.equal(licenceOf({ licenses: ['MIT', 'Apache-2.0'] }), '(MIT OR Apache-2.0)')
  // The written file is stable: the same input gives the same bytes.
  assert.equal(licenceFileText(r), licenceFileText(collectLicences([`${APP}/node_modules/nolic/index.js`], tree(files), {})))
})

test('ST-LIC-09 the committed list and the app lockfile pass the check as the build runs it [REQ-01][REQ-13]', () => {
  const list = join(ROOT, 'mobile', 'app', 'assets', 'licences.json')
  assert.ok(existsSync(list), 'mobile/app/assets/licences.json is generated by the app build and committed')
  // Gradle is not run here (it takes minutes); ST-LIC-17 runs the comparison over a saved report.
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'app', 'check-licences.mjs'), '--no-gradle'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /licences: \d+ shipped packages inside the allow-list/)
  assert.match(r.stdout, /android: \d+ native dependencies of the release build, each covered by a rule/)
})

test('ST-LIC-10 a package that ships no licence file gets the text the build carries, only when it has none of its own (K1) [REQ-13]', () => {
  const carried = (name) => (name === 'nolic' ? 'CARRIED TEXT' : null)
  const r = collectLicences([`${APP}/node_modules/nolic/index.js`, `${APP}/node_modules/vue/dist/vue.js`], tree(files), { carried })
  assert.deepEqual(r.problems, [])
  assert.equal(r.texts[r.packages.find((p) => p.name === 'nolic').textId], 'CARRIED TEXT')
  assert.deepEqual(checkShipped(r), [])
  // vue has its own file: the carried text is never preferred over it.
  const own = collectLicences([`${APP}/node_modules/vue/dist/vue.js`], tree(files), { carried: () => 'CARRIED TEXT' })
  assert.equal(own.texts[own.packages[0].textId], MIT_TEXT)
  // Nothing carried for a name: the problem is named, as before.
  assert.deepEqual(collectLicences([`${APP}/node_modules/nolic/index.js`], tree(files), { carried: () => null }).problems, ['nolic@1.0.0 has no licence text'])
})

test('ST-LIC-11 the texts the build carries cover the packages that ship none, and the app\'s own is the repository licence (K1) [REQ-13]', () => {
  const dir = join(ROOT, 'mobile', 'modules', 'licences', 'texts')
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))
  for (const name of ['@protomaps/basemaps', 'pmtiles', '@sqlite.org/sqlite-wasm', 'ir-data', 'ir-alerts']) {
    assert.ok(index[name], `${name} has a carried text`)
    assert.ok(readFileSync(join(dir, index[name]), 'utf8').trim().length > 500, `${name}: the text is not empty`)
  }
  assert.equal(readFileSync(join(dir, index['ir-data']), 'utf8'), readFileSync(join(ROOT, 'LICENSE'), 'utf8'))
  assert.match(readFileSync(join(dir, index['@sqlite.org/sqlite-wasm']), 'utf8'), /Apache License\s+Version 2\.0/)
  assert.match(readFileSync(join(dir, index.pmtiles), 'utf8'), /Protomaps LLC/)
})

// The native libraries of the APK (review 2, AP-04; architecture.md section 12 item 3; decision I-13).

const GRADLE_REPORT = `
------------------------------------------------------------
Project ':app'
------------------------------------------------------------

releaseRuntimeClasspath - Resolved configuration for runtime for variant: release
+--- androidx.appcompat:appcompat:1.7.1
|    +--- androidx.activity:activity:1.8.0 -> 1.11.0
|    |    \\--- org.jetbrains.kotlin:kotlin-stdlib:1.7.10 -> 2.2.20
|    |         +--- org.jetbrains:annotations:13.0 -> 23.0.0
|    |         \\--- org.jetbrains.kotlin:kotlin-stdlib-jdk8:1.8.0 -> 1.8.22 (c)
|    +--- org.jetbrains.kotlin:kotlin-stdlib -> 2.2.20 (*)
|    \\--- androidx.activity:activity:1.8.0 -> 1.11.0 (*)
+--- project :capacitor-android
|    \\--- androidx.appcompat:appcompat:1.7.1 (*)
\\--- com.google.android.gms:play-services-location:21.3.0

(c) - A dependency constraint, not a dependency.
`

const RULES = {
  rules: [
    { id: 'androidx', match: ['androidx.*:*'], name: 'AndroidX', licence: 'Apache-2.0', holder: 'The Android Open Source Project', homepage: 'https://developer.android.com/jetpack/androidx', text: 'apache.txt' },
    { id: 'kotlin', match: ['org.jetbrains.kotlin:*', 'org.jetbrains:annotations'], name: 'Kotlin', licence: 'Apache-2.0', holder: 'JetBrains s.r.o.', homepage: 'https://kotlinlang.org/', text: 'apache.txt' },
    { id: 'play', match: ['com.google.android.gms:play-services-*'], name: 'Google Play services', licence: 'Android Software Development Kit License', terms: 'I-13', holder: 'Google LLC', homepage: 'https://developer.android.com/studio/terms', text: 'google.txt' },
    { id: 'capacitor', match: ['project :capacitor-android'], npm: '@capacitor/android' },
  ],
}
const READ = {
  text: (f) => ({ 'apache.txt': 'Apache License Version 2.0 ...', 'google.txt': 'Google Play services is not open source ...' })[f] ?? null,
  npm: (n) => (n === '@capacitor/android' ? { name: '@capacitor/android', version: '8.6.0', licence: 'MIT', homepage: 'https://capacitorjs.com', text: MIT_TEXT } : null),
}

test('ST-LIC-12 the Gradle report is read as the resolved list: the version after ->, projects kept, constraints and repeats left out [REQ-13]', () => {
  assert.deepEqual(parseGradleDependencies(GRADLE_REPORT), [
    'androidx.activity:activity:1.11.0',
    'androidx.appcompat:appcompat:1.7.1',
    'com.google.android.gms:play-services-location:21.3.0',
    'org.jetbrains.kotlin:kotlin-stdlib:2.2.20',
    'org.jetbrains:annotations:23.0.0',
    'project :capacitor-android',
  ])
  // A run that printed an error and no tree is not an empty list.
  assert.throws(() => parseGradleDependencies('FAILURE: Build failed with an exception.'), /no dependency tree/)
})

test('ST-LIC-13 a Gradle dependency with no android-licences rule fails the check; so does one with two rules, and a rule that covers nothing [REQ-13]', () => {
  const deps = parseGradleDependencies(GRADLE_REPORT)
  assert.deepEqual(checkAndroid({ ...RULES, resolved: { command: 'x', dependencies: deps } }, READ), [])
  // A new library arrives in the build with no rule.
  const more = [...deps, 'net.zetetic:sqlcipher-android:4.17.0']
  assert.deepEqual(checkAndroid({ ...RULES, resolved: { command: 'x', dependencies: more } }, READ), [
    'net.zetetic:sqlcipher-android:4.17.0 is in the release build, but no rule in scripts/app/android-licences.json covers it',
  ])
  // Two rules for one library.
  const twice = { rules: [...RULES.rules, { ...RULES.rules[0], id: 'androidx-again', match: ['androidx.appcompat:*'] }], resolved: { command: 'x', dependencies: deps } }
  assert.ok(checkAndroid(twice, READ).some((p) => /androidx\.appcompat:appcompat:1\.7\.1 is covered by more than one rule/.test(p)))
  // A rule left over after its library went.
  const stale = { rules: [...RULES.rules, { ...RULES.rules[0], id: 'sqlcipher', match: ['net.zetetic:*'] }], resolved: { command: 'x', dependencies: deps } }
  assert.deepEqual(checkAndroid(stale, READ), ['rule sqlcipher covers nothing in the release build: remove it or fix its pattern'])
})

test('ST-LIC-14 a native library outside the allow-list fails unless it is the accepted exception, Play services under Google\'s terms (I-13); every rule needs a holder, a link and a text [REQ-13][REQ-01]', () => {
  const deps = parseGradleDependencies(GRADLE_REPORT)
  const withRules = (rules) => ({ rules, resolved: { command: 'x', dependencies: deps } })
  // The accepted exceptions, each a decision: Play services (I-13) and, since 9 December 2026, Google's Mobile Ads and
  // consent kits in a build with adverts (I-38; ST-LIC-19 holds that it covers only those).
  assert.deepEqual(Object.keys(TERMS), ['I-13', 'I-38'])
  // Without the named decision, Google's terms are outside the allow-list.
  const noTerms = RULES.rules.map((r) => (r.id === 'play' ? { ...r, terms: undefined } : r))
  assert.ok(checkAndroid(withRules(noTerms), READ).some((p) => /Google Play services.*outside the allow-list/.test(p)))
  // The decision covers only what it names: another library cannot borrow it.
  const borrowed = RULES.rules.map((r) => (r.id === 'kotlin' ? { ...r, licence: 'Proprietary', terms: 'I-13' } : r))
  assert.ok(checkAndroid(withRules(borrowed), READ).some((p) => /^Kotlin.*Proprietary/.test(p)))
  // GPL never.
  const gpl = RULES.rules.map((r) => (r.id === 'kotlin' ? { ...r, licence: 'GPL-3.0-only' } : r))
  assert.ok(checkAndroid(withRules(gpl), READ).some((p) => /^Kotlin.*GPL-3\.0-only/.test(p)))
  // No text, no holder, a plain http link.
  const bare = RULES.rules.map((r) => (r.id === 'androidx' ? { ...r, holder: '', text: 'missing.txt', homepage: 'http://example.org' } : r))
  const problems = checkAndroid(withRules(bare), READ)
  assert.ok(problems.includes('rule androidx: no licence text (missing.txt)'), problems.join('\n'))
  assert.ok(problems.includes('rule androidx has no holder'))
  assert.ok(problems.includes('rule androidx: the link must be https'))
})

test('ST-LIC-15 the native rows join the app list: one per rule, with the coordinates it covers; the npm half of a plugin is that package\'s row [REQ-13]', () => {
  const { rows, problems } = androidRows(RULES, READ, parseGradleDependencies(GRADLE_REPORT))
  assert.deepEqual(problems, [])
  assert.deepEqual(
    rows.map((r) => [r.name, r.version, r.licence]),
    [
      ['AndroidX', '', 'Apache-2.0'],
      ['Kotlin', '', 'Apache-2.0'],
      ['Google Play services', '21.3.0', 'Android Software Development Kit License'],
      ['@capacitor/android', '8.6.0', 'MIT'],
    ],
  )
  assert.deepEqual(rows[0].parts, ['androidx.activity:activity 1.11.0', 'androidx.appcompat:appcompat 1.7.1'])
  assert.equal(rows[2].terms, 'I-13')
  assert.equal(rows[2].holder, 'Google LLC')
  // Merged with the bundle's rows by the collector: the fields come through, a package already there is not doubled.
  const r = collectLicences([`${APP}/node_modules/vue/dist/vue.js`], tree(files), { extra: [...rows, { ...rows[3] }] })
  assert.deepEqual(r.problems, [])
  const play = r.packages.find((p) => p.name === 'Google Play services')
  assert.equal(play.terms, 'I-13')
  assert.equal(play.homepage, 'https://developer.android.com/studio/terms')
  assert.deepEqual(r.packages.find((p) => p.name === 'AndroidX').parts, rows[0].parts)
  assert.equal(r.packages.filter((p) => p.name === '@capacitor/android').length, 1)
  assert.deepEqual(checkShipped(r), [])
  // And the list must hold them: a list without the native rows fails.
  assert.deepEqual(checkAndroidInList(r, rows), [])
  const without = { ...r, packages: r.packages.filter((p) => p.name !== 'AndroidX') }
  assert.deepEqual(checkAndroidInList(without, rows), ['the app list has no row for AndroidX (a native library): rebuild the app (make app) to write it'])
})

test('ST-LIC-16 the committed rules cover the release build as last resolved, Play services is listed under Google\'s terms with a link, and the app list carries the native rows [REQ-13][REQ-01]', () => {
  const android = JSON.parse(readFileSync(ANDROID_PATH, 'utf8'))
  const deps = android.resolved.dependencies
  assert.match(android.resolved.command, /releaseRuntimeClasspath/)
  for (const must of ['com.google.android.gms:play-services-location:', 'net.zetetic:sqlcipher-android:', 'org.apache.cordova:framework:', 'androidx.core:core-splashscreen:', 'project :capacitor-android', 'project :ir-alerts']) {
    assert.ok(deps.some((d) => d.startsWith(must)), `${must} is in the resolved list`)
  }
  assert.deepEqual(coverage(android).problems, [])
  const play = android.rules.find((r) => r.match.includes('com.google.android.gms:play-services-*'))
  assert.equal(play.terms, 'I-13')
  assert.equal(licenceAllowed(play.licence), false, 'Play services is not listed as open source')
  assert.match(play.homepage, /^https:\/\/developer\.android\.com\//)
  const list = JSON.parse(readFileSync(join(ROOT, 'mobile', 'app', 'assets', 'licences.json'), 'utf8'))
  for (const name of ['Google Play services', 'AndroidX (Android Jetpack)', 'SQLCipher for Android', '@capacitor/android', 'Apache Cordova Android']) {
    assert.ok(list.packages.some((p) => p.name === name), `${name} is in the app list`)
  }
})

test('ST-LIC-18 the project\'s own plugins ship under the repository\'s licence, the AGPL (I-30); no other package may borrow that [REQ-13][REQ-01]', () => {
  assert.deepEqual(OWN, { names: ['ir-alerts', 'ir-data'], licence: 'AGPL-3.0-only' })
  assert.deepEqual(checkShipped(shipped([pkg('ir-alerts', 'AGPL-3.0-only'), pkg('ir-data', 'AGPL-3.0-only')])), [])
  assert.equal(checkShipped(shipped([pkg('ir-data', 'GPL-3.0-only')])).length, 1)
  assert.equal(checkShipped(shipped([pkg('someone-else', 'AGPL-3.0-only')])).length, 1)
})

test('ST-LIC-17 the check compares the rules with the release build Gradle resolves: a new dependency fails, and a list that moved on must be refreshed [REQ-13]', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lic-'))
  const android = JSON.parse(readFileSync(ANDROID_PATH, 'utf8'))
  const tree = android.resolved.dependencies.map((d) => `+--- ${d}`).join('\n')
  const run = (report) => {
    writeFileSync(join(dir, 'report.txt'), report)
    return spawnSync(process.execPath, [join(ROOT, 'scripts', 'app', 'check-licences.mjs'), '--gradle-output', join(dir, 'report.txt')], { encoding: 'utf8' })
  }
  const same = run(`${tree}\n`)
  assert.equal(same.status, 0, same.stdout + same.stderr)
  assert.match(same.stdout, /android: \d+ native dependencies of the release build, each covered by a rule \(Gradle report/)
  const added = run(`${tree}\n+--- org.example:newlib:1.0\n`)
  assert.equal(added.status, 1)
  assert.match(added.stdout, /FAIL org\.example:newlib:1\.0 is in the release build, but no rule in scripts\/app\/android-licences\.json covers it/)
  assert.match(added.stdout, /FAIL the resolved list in scripts\/app\/android-licences\.json is not the release build's: run node scripts\/app\/check-licences\.mjs --refresh-android/)
  const broken = run('FAILURE: Build failed with an exception.\n')
  assert.equal(broken.status, 1)
  assert.match(broken.stdout, /no dependency tree/)
})

test('ST-LIC-18 a licence text read with Windows line endings gets the same id and the same text as with Unix ones, so a build in a fresh checkout leaves the committed list unchanged [REQ-13]', () => {
  const lf = 'GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3\n\nPreamble\n'
  const crlf = lf.replace(/\n/g, '\r\n')
  const ids = [`${APP}/node_modules/nolic/index.js`]
  const a = collectLicences(ids, tree(files), { carried: () => lf })
  const b = collectLicences(ids, tree(files), { carried: () => crlf })
  assert.equal(a.packages[0].textId, b.packages[0].textId)
  assert.equal(licenceFileText(a), licenceFileText(b))
  assert.equal(b.texts[b.packages[0].textId], lf)
  const own = collectLicences([`${APP}/node_modules/vue/dist/vue.js`], tree({ ...files, [`${APP}/node_modules/vue/LICENSE`]: MIT_TEXT.replace(/\n/g, '\r\n') }), {})
  assert.equal(own.texts[own.packages[0].textId], MIT_TEXT.replace(/\r\n/g, '\n'))
})

// The advertising kit (decision I-38): a build with it has a second list; a rule marked `ads` covers only that list.
const ADS_RULE = {
  id: 'ads', ads: true, match: ['com.google.android.gms:play-services-ads', 'com.google.android.ump:user-messaging-platform'],
  name: "Google Mobile Ads and Google's consent kit", licence: 'Android Software Development Kit License', terms: 'I-38',
  holder: 'Google LLC', homepage: 'https://developer.android.com/studio/terms', text: 'google.txt',
}
const PLAY_EXCEPT = { ...RULES.rules[2], except: ['com.google.android.gms:play-services-ads'] }
const KIT = ['com.google.android.gms:play-services-ads:25.4.0', 'com.google.android.ump:user-messaging-platform:4.0.0']

test('ST-LIC-19 the kit\'s rule covers what only a build with adverts has, under its own decision; Play services leaves it those parts [REQ-13][REQ-18]', () => {
  const release = parseGradleDependencies(GRADLE_REPORT)
  const file = { rules: [RULES.rules[0], RULES.rules[1], PLAY_EXCEPT, RULES.rules[3], ADS_RULE], resolved: { command: 'x', dependencies: release }, resolvedWithAds: { command: 'y', dependencies: [...release, ...KIT].sort() } }
  assert.deepEqual(checkAndroid(file, READ), [])
  const { rows } = androidRows(file, READ)
  const kit = rows.find((r) => r.name === ADS_RULE.name)
  assert.equal(kit.terms, 'I-38')
  assert.equal(kit.ads, true)
  assert.deepEqual(kit.parts, ['com.google.android.gms:play-services-ads 25.4.0', 'com.google.android.ump:user-messaging-platform 4.0.0'])
  assert.equal(rows.find((r) => r.name === 'Google Play services').ads, undefined)
  // Without the exception, Play services would claim the ads library as well: two rules.
  const both = { ...file, rules: file.rules.map((r) => (r.id === 'play' ? RULES.rules[2] : r)) }
  assert.ok(checkAndroid(both, READ).some((p) => /play-services-ads:25\.4\.0 is covered by more than one rule \(play, ads\)/.test(p)))
  // The decision covers only the kit: another library cannot borrow I-38.
  const borrowed = file.rules.map((r) => (r.id === 'kotlin' ? { ...r, licence: 'Proprietary', terms: 'I-38' } : r))
  assert.ok(checkAndroid({ ...file, rules: borrowed }, READ).some((p) => /^Kotlin.*Proprietary/.test(p)))
})

test('ST-LIC-20 a release made without the ids carries none of the kit: a kit rule covering the release list fails, as does one covering nothing, and a kit library with no rule [REQ-13][REQ-18]', () => {
  const release = parseGradleDependencies(GRADLE_REPORT)
  const rules = [RULES.rules[0], RULES.rules[1], PLAY_EXCEPT, RULES.rules[3], ADS_RULE]
  // the kit has slipped into the release list
  const leaked = { rules, resolved: { command: 'x', dependencies: [...release, KIT[0]].sort() }, resolvedWithAds: { command: 'y', dependencies: [...release, ...KIT].sort() } }
  assert.ok(checkAndroid(leaked, READ).some((p) => /rule ads is the advertising kit's, but covers com\.google\.android\.gms:play-services-ads:25\.4\.0 in the release build/.test(p)))
  // no list with the kit at all: the kit's rule covers nothing
  const none = { rules, resolved: { command: 'x', dependencies: release } }
  assert.ok(checkAndroid(none, READ).includes('rule ads covers nothing in a build with the advertising kit: remove it or fix its pattern'))
  // a library only the kit's build has, which no rule covers
  const stray = { rules, resolved: { command: 'x', dependencies: release }, resolvedWithAds: { command: 'y', dependencies: [...release, ...KIT, 'org.example:adlib:1.0'].sort() } }
  assert.ok(checkAndroid(stray, READ).includes('org.example:adlib:1.0 is in a build with the advertising kit, but no rule in scripts/app/android-licences.json covers it'))
  // a rule not marked as the kit's that covers only the kit's build is refused like any rule covering nothing in the release
  const unmarked = { ...stray, rules: [...rules, { ...RULES.rules[0], id: 'adlib', match: ['org.example:adlib'] }] }
  assert.ok(checkAndroid(unmarked, READ).includes('rule adlib covers nothing in the release build: remove it or fix its pattern'))
})

test('ST-LIC-22 a release made with the AdMob ids (IR_ADMOB_APP_ID set) must resolve the list with the kit, which its rules then cover, with a row in the app list for each; without the ids that list still fails [REQ-13][REQ-18]', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lic-ads-'))
  const android = JSON.parse(readFileSync(ANDROID_PATH, 'utf8'))
  const treeOf = (deps) => `${deps.map((d) => `+--- ${d}`).join('\n')}\n`
  const { IR_ADMOB_APP_ID: _drop, ...plain } = process.env
  // Google's published sample id (scripts/app/ad-ids.mjs): the check reads only whether the id is set, never which.
  const withIds = { ...plain, IR_ADMOB_APP_ID: 'ca-app-pub-3940256099942544~3347511713' }
  const run = (deps, env) => {
    writeFileSync(join(dir, 'report.txt'), treeOf(deps))
    return spawnSync(process.execPath, [join(ROOT, 'scripts', 'app', 'check-licences.mjs'), '--gradle-output', join(dir, 'report.txt')], { encoding: 'utf8', env })
  }
  // With the ids, the release build's list is the one with the kit (as on 9 December for 0.3.0): it passes.
  const ads = run(android.resolvedWithAds.dependencies, withIds)
  assert.equal(ads.status, 0, ads.stdout + ads.stderr)
  assert.match(ads.stdout, new RegExp(`android: ${android.resolvedWithAds.dependencies.length} native dependencies of the release build, which carries the advertising kit \\(IR_ADMOB_APP_ID set\\): the list of a build with the kit, each covered by a rule`))
  // With the ids, a release list without the kit is wrong: the ids would be in a build that cannot show adverts.
  const noKit = run(android.resolved.dependencies, withIds)
  assert.equal(noKit.status, 1)
  assert.match(noKit.stdout, /FAIL a release with the AdMob ids \(IR_ADMOB_APP_ID set\) must resolve exactly the list of a build with the advertising kit \(resolvedWithAds in scripts\/app\/android-licences\.json\), and it does not/)
  // With the ids, a library the kit's list does not have fails as a stale list, and as one no rule covers.
  const extra = run([...android.resolvedWithAds.dependencies, 'org.example:newlib:1.0'].sort(), withIds)
  assert.equal(extra.status, 1)
  assert.match(extra.stdout, /FAIL a release with the AdMob ids \(IR_ADMOB_APP_ID set\) must resolve exactly the list/)
  assert.match(extra.stdout, /FAIL org\.example:newlib:1\.0 is in a build with the advertising kit, but no rule/)
  // With the ids, the app's list must still hold a row for each rule of that build.
  const list = JSON.parse(readFileSync(join(ROOT, 'mobile', 'app', 'assets', 'licences.json'), 'utf8'))
  const kitRow = android.rules.find((r) => r.ads === true).name
  writeFileSync(join(dir, 'list.json'), JSON.stringify({ ...list, packages: list.packages.filter((p) => p.name !== kitRow) }))
  writeFileSync(join(dir, 'report.txt'), treeOf(android.resolvedWithAds.dependencies))
  const noRow = spawnSync(process.execPath, [join(ROOT, 'scripts', 'app', 'check-licences.mjs'), '--gradle-output', join(dir, 'report.txt'), '--list', join(dir, 'list.json')], { encoding: 'utf8', env: withIds })
  assert.equal(noRow.status, 1)
  assert.ok(noRow.stdout.includes(`FAIL the app list has no row for ${kitRow} (a native library)`), noRow.stdout)
  // Without the ids nothing changes: the kit in the release list fails (a release without the ids carries none of it).
  const leaked = run(android.resolvedWithAds.dependencies, plain)
  assert.equal(leaked.status, 1)
  assert.match(leaked.stdout, /FAIL rule \S+ is the advertising kit's, but covers \S+ in the release build/)
  assert.match(leaked.stdout, /FAIL the resolved list in scripts\/app\/android-licences\.json is not the release build's/)
  assert.equal(run(android.resolved.dependencies, plain).status, 0)
})

test('ST-LIC-21 the committed rules: the kit\'s list is the debug build\'s, it holds the Mobile Ads and consent kits and the plugin, and the release list holds none of them [REQ-13][REQ-18]', () => {
  const android = JSON.parse(readFileSync(ANDROID_PATH, 'utf8'))
  assert.match(android.resolvedWithAds.command, /debugRuntimeClasspath/)
  const kit = ['com.google.android.gms:play-services-ads:', 'com.google.android.ump:user-messaging-platform:', 'project :capacitor-community-admob']
  for (const must of kit) {
    assert.ok(android.resolvedWithAds.dependencies.some((d) => d.startsWith(must)), `${must} is in the list with the kit`)
    assert.ok(!android.resolved.dependencies.some((d) => d.startsWith(must)), `${must} is not in the release list`)
  }
  assert.deepEqual(coverage(android).problems, [])
  const ads = android.rules.find((r) => r.terms === 'I-38')
  assert.equal(ads.ads, true)
  assert.equal(licenceAllowed(ads.licence), false, 'the kits are not listed as open source')
})

test('ST-PHOTO-02 the licence lists carry the camera plugin\'s native libraries and Uppy\'s packages, each under an allowed licence, and no test tool rides along [REQ-22][REQ-13]', () => {
  const android = JSON.parse(readFileSync(ANDROID_PATH, 'utf8'))
  const rule = (dep) => android.rules.find((r) => r.match.some((p) => new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(dep)))
  for (const list of [android.resolved.dependencies, android.resolvedWithAds.dependencies]) {
    for (const dep of ['project :capacitor-camera', 'io.ionic.libs:ioncamera-android', 'com.google.android.material:material', 'androidx.camera:camera-core']) {
      const found = list.find((d) => d === dep || d.startsWith(`${dep}:`))
      assert.ok(found, `${dep} is in the resolved list`)
      const r = rule(found.startsWith('project ') ? found : found.split(':').slice(0, 2).join(':'))
      assert.ok(r, `${dep} has a rule`)
      assert.ok(r.npm === '@capacitor/camera' || licenceAllowed(r.licence), `${dep}: ${r.licence}`)
    }
    // the camera library's Maven record lists JUnit at run time: the app's build.gradle keeps it (EPL) and Hamcrest out
    assert.equal(list.some((d) => /^(junit:junit|org\.hamcrest:)/.test(d)), false, 'no JUnit or Hamcrest in what the app carries')
  }
  assert.deepEqual(coverage(android).problems, [])
  // The JavaScript side: what the app build found in the bundle (mobile/app/assets/licences.json, written by the build).
  const shippedList = JSON.parse(readFileSync(join(ROOT, 'mobile', 'app', 'assets', 'licences.json'), 'utf8'))
  const names = new Map(shippedList.packages.map((p) => [p.name, p]))
  for (const name of ['@capacitor/camera', '@uppy/core', '@uppy/xhr-upload', 'preact']) {
    assert.ok(names.has(name), `${name} is in the app's list`)
    assert.ok(licenceAllowed(names.get(name).licence), `${name}: ${names.get(name).licence}`)
  }
})
