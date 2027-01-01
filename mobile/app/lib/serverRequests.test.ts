// Every request to our server's API goes through ServerClient (core/src/server/client.ts), behind the account side's
// HTTP wrapper (lib/account/side.ts), which is the one place that sees each answer: it is how a 426 upgrade_required
// reaches the Update screen (REQ-26), and how the connectivity store hears the server. This test lists every file that
// reaches the network some other way, with the reason it may; a new one fails here until it is checked and added.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DIRS = ['core/src', 'mobile/app']
const DIRECT = /\bhttp\.request\(|\bfetch\(|XMLHttpRequest|CapacitorHttp|new ServerClient\(/

/** Files that reach the network without ServerClient, and why that is right. */
const ALLOWED: Record<string, string> = {
  'core/src/server/client.ts': 'ServerClient itself',
  'mobile/app/lib/account/side.ts': "builds the one ServerClient over the wrapper that sees every answer",
  'mobile/app/lib/adapters/http/browser.ts': 'the HTTP port ServerClient sends through (browser)',
  'mobile/app/lib/adapters/http/phone.ts': 'the HTTP port ServerClient sends through (phone)',
  'mobile/app/lib/adapters/upload/phone.ts': "the photo upload, the web view's own XHR: it carries the app's token in the agent, and the server applies the minimum to it",
  'mobile/app/lib/adapters/upload/uppy.ts': 'the same upload (Uppy), and its check of a sent photo',
  'mobile/app/components/settings/devCorner.ts': "the developer corner's health check (debug builds; /v1/health is never refused)",
  'mobile/app/lib/adapters/ads/list.ts': 'the advertisements file, a data file, not the API',
  'mobile/app/lib/adapters/geocoder/postcodes.ts': 'postcodes.io, not our server',
  'mobile/app/lib/adapters/storage/browser.ts': 'data files, not the API',
  'mobile/app/lib/adapters/storage/phone.ts': 'data files and files on the phone, not the API',
  'mobile/app/lib/adapters/storage/iosInstaller.ts': 'data files, not the API',
  'mobile/app/lib/adapters/storage/webInstaller.ts': 'data files, not the API',
  'mobile/app/lib/adapters/capture/phone.ts': 'a photo file on the phone',
  'mobile/app/lib/map/baseLayers/overviewFile.ts': "the map's overview file, bundled with the app",
  'mobile/app/lib/map/offline/OfflineLayer.ts': 'the offline map, bundled with the app',
  'mobile/app/pages/settings/licences.vue': 'the licence texts, bundled with the app',
  'mobile/app/stores/data.ts': "the bundled places' manifest",
}

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...files(p))
    else if (/\.(ts|vue)$/.test(name) && !/\.(test|spec)\.ts$|testkit|\/fakes?\.ts$/.test(p)) out.push(p)
  }
  return out
}

describe('requests to the server', () => {
  it('AU-UPGRADE-10 nothing reaches the network outside ServerClient but the files listed with their reason [REQ-26]', () => {
    const found = DIRS.flatMap((d) => files(join(ROOT, d)))
      .filter((p) => DIRECT.test(readFileSync(p, 'utf8')))
      .map((p) => relative(ROOT, p))
      .sort()
    expect(found).toEqual(Object.keys(ALLOWED).sort())
  })
})
