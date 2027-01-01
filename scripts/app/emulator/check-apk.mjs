#!/usr/bin/env node
// Checks the debug APK holds what the app needs to start with no connection, and that a release build could not
// reach anything over plain HTTP. Prints PASSED or FAILED (and each problem); exits 0 or 1.
//
//   node scripts/app/emulator/check-apk.mjs [APK]     default: mobile/android/app/build/outputs/apk/debug/app-debug.apk
//
// The APK must hold, uncompressed (stored) so they can be streamed and read by byte range:
//   assets/public/data/snapshot/manifest.json     the release manifest (deflated is fine; it is read whole)
//   the database and the points file              as places-<v>.db.gz / .pts.gz, or, because the Android Gradle plugin
//                                                 unzips an asset named *.gz and drops the suffix, as .db / .pts;
//                                                 either way the size and the SHA-256 must be the manifest's
//   assets/public/offline-map/                    the offline map, every piece of the one pinned in offline-map.json
//   assets/public/basemap/overview.pmtiles        the built-in overview map, the same bytes as the built source
// The release manifest check reads the merged release AndroidManifest.xml when Gradle has made it (processReleaseManifest),
// and always the sources: app/src/main must forbid cleartext and only app/src/debug may allow the emulator host.
// Last, the licence check, which compares the native libraries' rules with Gradle's resolved release list.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { backupProblems, cleartextProblems, linkFilterProblems, openApk, sha256 } from './lib/apk.mjs'
import { main as checkLicences } from '../check-licences.mjs'
import { mapProblems } from '../basemap/offline-map.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const android = join(root, 'mobile', 'android', 'app')
const apkPath = process.argv[2] ?? join(android, 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const SNAP = 'assets/public/data/snapshot/'

const problems = []
const notes = []
const bad = (m) => problems.push(m)

function checkApk() {
  if (!existsSync(apkPath)) return bad(`no APK at ${apkPath} (run make apk)`)
  const apk = openApk(apkPath)
  const get = (n) => apk.entries.get(n)

  const mEntry = get(`${SNAP}manifest.json`)
  if (!mEntry) return bad(`${SNAP}manifest.json is not in the APK`)
  const manifestBytes = apk.bytes(mEntry)
  const m = JSON.parse(manifestBytes.toString('utf8'))
  const source = join(root, 'mobile', 'public', 'data', 'snapshot', 'manifest.json')
  if (existsSync(source) && sha256(readFileSync(source)) !== sha256(manifestBytes)) {
    bad('the manifest in the APK is not the one make data built (rebuild the APK)')
  }
  notes.push(`snapshot ${m.dataVersion}: ${m.counts?.places} places, ${m.counts?.layers} layers`)

  for (const [kind, f] of [['database', m.db], ['points file', m.points]]) {
    const rawName = f.file.replace(/\.gz$/, '')
    const gz = get(SNAP + f.file)
    const raw = get(SNAP + rawName)
    const e = gz ?? raw
    if (!e) {
      bad(`the ${kind} is in the APK neither as ${f.file} nor as ${rawName}`)
      continue
    }
    const wantBytes = gz ? f.gzipBytes : f.bytes
    const wantHash = gz ? f.gzipSha256 : f.sha256
    if (e.method !== 0) bad(`${e.name.slice(SNAP.length)} is compressed in the APK (method ${e.method}); it must be stored so it can be streamed`)
    if (e.size !== wantBytes) bad(`${e.name.slice(SNAP.length)} is ${e.size} bytes, the manifest says ${wantBytes}`)
    else if (sha256(apk.bytes(e)) !== wantHash) bad(`${e.name.slice(SNAP.length)} has the wrong SHA-256`)
    else notes.push(`${kind}: ${e.name.slice(SNAP.length)}, ${e.size} bytes, stored, SHA-256 ok${gz ? '' : ' (unzipped by the build; the installer copies it)'}`)
  }

  const pm = get('assets/public/basemap/overview.pmtiles')
  if (!pm) bad('assets/public/basemap/overview.pmtiles is not in the APK')
  else {
    if (pm.method !== 0) bad(`overview.pmtiles is compressed in the APK (method ${pm.method}); range reads need it stored`)
    const bytes = apk.bytes(pm)
    if (bytes.toString('latin1', 0, 7) !== 'PMTiles') bad('overview.pmtiles does not start with the PMTiles magic')
    const built = join(root, 'mobile', 'public', 'basemap', 'overview.pmtiles')
    if (existsSync(built) && sha256(readFileSync(built)) !== sha256(bytes)) bad('overview.pmtiles in the APK is not the one make data built')
    notes.push(`overview basemap: ${pm.size} bytes, stored`)
  }
  // The offline map: the pinned one, every piece there, stored and whole.
  const pin = JSON.parse(readFileSync(join(root, 'scripts', 'app', 'basemap', 'offline-map.json'), 'utf8'))
  const piecesOf = (n) => apk.entries.get(`assets/public/offline-map/${n}`)
  for (const p of mapProblems(pin, (n) => {
    const e = piecesOf(n)
    if (e && n !== 'map.json' && e.method !== 0) bad(`offline-map/${n} is compressed in the APK; it must be stored`)
    return e ? apk.bytes(e) : null
  })) bad(`offline map: ${p}`)
  notes.push(`offline map ${pin.version}: ${((pin.base.bytes + pin.detail.bytes) / 1e6).toFixed(0)} MB`)
  for (const n of ['assets/public/index.html', 'assets/capacitor.plugins.json']) if (!get(n)) bad(`${n} is not in the APK`)
  const plugins = get('assets/capacitor.plugins.json')
  if (plugins) {
    const text = apk.bytes(plugins).toString('utf8')
    for (const p of ['ir-data', 'ir-alerts', '@capacitor-community/sqlite']) if (!text.includes(`"${p}"`)) bad(`the plugin ${p} is not registered in capacitor.plugins.json`)
  }
}

function checkRelease() {
  const read = (p) => readFileSync(p, 'utf8')
  const mainManifest = read(join(android, 'src', 'main', 'AndroidManifest.xml'))
  const mainNet = read(join(android, 'src', 'main', 'res', 'xml', 'network_security_config.xml'))
  const sources = cleartextProblems(mainManifest, [['src/main network_security_config.xml', mainNet]])
  for (const p of sources) bad(`release (sources): ${p}`)
  const xml = (n) => read(join(android, 'src', 'main', 'res', 'xml', n))
  for (const p of backupProblems(mainManifest, xml('backup_rules.xml'), xml('data_extraction_rules.xml'))) bad(`backup: ${p}`)
  const identity = JSON.parse(read(join(root, 'mobile', 'app-identity.json')))
  for (const p of linkFilterProblems(mainManifest, identity.scheme)) bad(`links: ${p}`)
  const merged = join(android, 'build', 'intermediates', 'merged_manifests', 'release', 'processReleaseManifest', 'AndroidManifest.xml')
  if (existsSync(merged)) {
    for (const p of cleartextProblems(read(merged), [['src/main network_security_config.xml', mainNet]])) bad(`release (merged manifest): ${p}`)
    notes.push('release manifest (merged) forbids cleartext')
  } else {
    notes.push('merged release manifest not built (gradlew :app:processReleaseManifest); the sources were checked')
  }
  const debugNet = join(android, 'src', 'debug', 'res', 'xml', 'network_security_config.xml')
  if (existsSync(debugNet)) {
    const text = read(debugNet).replace(/<!--[\s\S]*?-->/g, '')
    const hosts = [...text.matchAll(/<domain[^>]*>([^<]+)<\/domain>/g)].map((x) => x[1].trim())
    const allowed = new Set(['10.0.2.2', 'localhost'])
    for (const h of hosts) if (!allowed.has(h)) bad(`the debug network config allows cleartext to ${h}; only 10.0.2.2 and localhost are allowed`)
    notes.push(`debug config allows cleartext only to ${hosts.join(', ') || 'nothing'}`)
  }
}

// The licences of what the APK holds (architecture.md section 12 item 3; review 2, AP-04): the shipped JavaScript
// list, and the native libraries of scripts/app/android-licences.json against what Gradle resolves for the release
// build now (check-licences runs Gradle when the SDK is here, which it is wherever an APK was built).
function checkNativeLicences() {
  console.log('  licences (node scripts/app/check-licences.mjs):')
  if (checkLicences([]) !== 0) bad('the licence check failed (lines above): a native library with no rule, a stale list, or a licence outside the allow-list')
}

try {
  checkApk()
  checkRelease()
  checkNativeLicences()
} catch (e) {
  bad(`${e.message}`)
}
for (const n of notes) console.log(`  ${n}`)
for (const p of problems) console.log(`  PROBLEM: ${p}`)
console.log(problems.length === 0 ? 'PASSED: the APK holds the snapshot, the points file, the manifest and the overview basemap; a release build forbids cleartext' : `FAILED: ${problems.length} problem(s)`)
process.exit(problems.length === 0 ? 0 : 1)
