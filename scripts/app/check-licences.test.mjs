// Tests of the licence check (architecture.md section 12, D-ARCH-28; decisions.md I-14) and of the collector that
// makes the app's third-party list from the client bundle. Every bad case must fail; the trees are held in memory.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALLOWED, checkDevTree, checkShipped, licenceAllowed, licenceForbidden } from './check-licences.mjs'
import { collectLicences, licenceFileText, licenceOf, moduleFile } from '../../mobile/modules/licences/collect.mjs'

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
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'app', 'check-licences.mjs')], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /licences: \d+ shipped packages inside the allow-list/)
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
