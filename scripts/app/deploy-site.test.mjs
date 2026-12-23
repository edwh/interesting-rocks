// scripts/site/deploy-site.sh --apply refuses a build that would take a layer off the live site (the Milestone Society's
// three layers are the likely ones: their data is never committed). Run on a copy of the scripts with ssh and rsync
// replaced by stand-ins, so nothing leaves this machine.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { missingLayers } from '../site/missing-layers.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const layers = (...keys) => JSON.stringify(keys.map((key) => ({ key, name: key })))

test('ST-DEPLOY-01 missingLayers names the live layers a build lacks, in the live order', () => {
  assert.deepEqual(missingLayers(JSON.parse(layers('rocks', 'tollhouses', 'milestones', 'waysidecrosses')), JSON.parse(layers('milestones', 'rocks'))), ['tollhouses', 'waysidecrosses'])
  assert.deepEqual(missingLayers(JSON.parse(layers('rocks')), JSON.parse(layers('rocks', 'wells'))), [])
})

function deploy (liveLayers, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-site-'))
  const site = join(dir, 'scripts', 'site')
  const bin = join(dir, 'bin')
  mkdirSync(site, { recursive: true })
  mkdirSync(bin)
  mkdirSync(join(dir, 'build', 'site', 'map', 'data'), { recursive: true })
  for (const f of ['deploy-site.sh', 'missing-layers.mjs']) copyFileSync(join(ROOT, 'scripts', 'site', f), join(site, f))
  chmodSync(join(site, 'deploy-site.sh'), 0o755)
  writeFileSync(join(dir, 'build', 'site', 'index.html'), '<p>Get it on Google Play</p>')
  writeFileSync(join(dir, 'build', 'site', '404.html'), '')
  writeFileSync(join(dir, 'build', 'site', 'map', 'data', 'layers.json'), layers('rocks', 'milestones'))
  writeFileSync(join(dir, 'live.json'), liveLayers)
  // ssh prints the live layers for the cat and succeeds otherwise; rsync leaves a mark that it ran.
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh\ncase "$*" in *cat*layers.json*) cat ${JSON.stringify(join(dir, 'live.json'))} ;; esac\nexit 0\n`, { mode: 0o755 })
  writeFileSync(join(bin, 'rsync'), `#!/bin/sh\ntouch ${JSON.stringify(join(dir, 'copied'))}\n`, { mode: 0o755 })
  const r = spawnSync('bash', [join(site, 'deploy-site.sh'), '--apply'], {
    encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, IR_SITE_HOST: 'stand-in', ...env },
  })
  const copied = existsSync(join(dir, 'copied'))
  rmSync(dir, { recursive: true, force: true })
  return { ...r, copied }
}

test('ST-DEPLOY-02 --apply copies nothing when the live site has a layer the build lacks, unless told to', () => {
  const refused = deploy(layers('rocks', 'milestones', 'tollhouses', 'boundarystones'))
  assert.equal(refused.status, 1, refused.stderr)
  assert.equal(refused.copied, false)
  assert.match(refused.stderr, /layers this build lacks: tollhouses, boundarystones\./)
  assert.match(refused.stderr, /Milestone Society/)

  const allowed = deploy(layers('rocks', 'milestones', 'tollhouses'), { IR_SITE_ALLOW_FEWER_LAYERS: '1' })
  assert.equal(allowed.status, 0, allowed.stderr)
  assert.equal(allowed.copied, true)
})

test('ST-DEPLOY-03 --apply goes ahead when the build has every live layer, or the site has none yet', () => {
  for (const live of [layers('rocks'), layers('milestones', 'rocks'), '']) {
    const r = deploy(live)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.copied, true)
  }
})
