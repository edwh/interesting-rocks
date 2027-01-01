// Starts what the browser tests need (testing.md 4.2), in order, each step failing the run with the log tail:
//   1. the fixture data (build/fixture-data/v1 and v2) when it is missing or older than its inputs
//   2. the generated e2e site (IR_BUILD=e2e, the fixture snapshot bundled, the server and data addresses on the host)
//   3. the real Go server, built to build/e2e/rocks-server-<port> and run on a temporary database
//   4. the static host
// Nothing is reused: a port in use stops the run (a stale server must not be able to make a test pass). The mail sink
// (step 2 of the design) arrives with the sign-in milestone, whose tests need it.
import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startHost } from './host'
import type { RunningHost } from './host'
import { isPerfRun } from './perfRun'
import { readPorts, repoRoot } from './ports'

const root = repoRoot()
const mobile = join(root, 'mobile')
const results = join(root, 'test-results', 'e2e')
export const PIDS_FILE = join(results, 'pids.json')
/** The owner's published contact, given to the server and to the app's build alike (the tests read it as IR_OWNER_CONTACT). */
export const OWNER_CONTACT = 'contact-e2e@example.test'

function tail(file: string, lines = 30): string {
  try {
    return readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n')
  } catch {
    return '(no log)'
  }
}

function run(label: string, cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv; log: string; limitMs: number }): void {
  const fd = openSync(opts.log, 'w')
  const r = spawnSync(cmd, args, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, stdio: ['ignore', fd, fd], timeout: opts.limitMs })
  if (r.status !== 0) {
    throw new Error(`e2e set-up: ${label} failed (${r.error?.message ?? `exit ${r.status}`}, limit ${opts.limitMs / 1000} s). Log tail of ${opts.log}:\n${tail(opts.log)}`)
  }
}

function newestMtime(paths: string[]): number {
  let newest = 0
  const walk = (p: string): void => {
    if (!existsSync(p)) return
    const s = statSync(p)
    if (s.isDirectory()) {
      for (const name of readdirSync(p)) {
        if (name === 'node_modules' || name === '.nuxt' || name.startsWith('.output')) continue
        walk(join(p, name))
      }
    } else newest = Math.max(newest, s.mtimeMs)
  }
  paths.forEach(walk)
  return newest
}

async function waitUntil(label: string, limitMs: number, ok: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + limitMs
  while (Date.now() < end) {
    if (await ok().catch(() => false)) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`e2e set-up: ${label} was not ready within ${limitMs / 1000} s`)
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  mkdirSync(results, { recursive: true })
  const ports = readPorts(root)
  // A port already in use stops the run at once, naming the owner; it never takes another.
  const { checkFree } = (await import(join(root, 'scripts', 'app', 'ports.mjs'))) as { checkFree(p: object): Promise<void> }
  await checkFree({ web: ports.web, server: ports.server })

  // 1. Fixture data.
  const fixtureRoot = join(root, 'build', 'fixture-data')
  const fixtureInputs = newestMtime([join(root, 'data', 'fixture'), join(root, 'scripts', 'app', 'lib'), join(root, 'scripts', 'app', 'build-app-db.mjs')])
  const v1 = join(fixtureRoot, 'v1', 'manifest.json')
  const v2 = join(fixtureRoot, 'v2', 'manifest.json')
  if (!existsSync(v1) || !existsSync(v2) || statSync(v1).mtimeMs < fixtureInputs) {
    for (const v of ['v1', 'v2']) {
      run(`building fixture data ${v}`, 'node', ['--disable-warning=ExperimentalWarning', 'scripts/app/build-app-db.mjs', '--fixture', v, '--bundle', join(fixtureRoot, v), '--quiet'], {
        cwd: root,
        log: join(results, `fixture-${v}.log`),
        limitMs: 60_000,
      })
    }
  }

  // 2. The e2e site, unless a caller says it is already built. The perf project (testing.md section 8) runs against a
  // site that bundles the full data of build/app-data/data (119,573 places), in its own output folder.
  const perf = isPerfRun()
  // The test workers start after this and read it (they do not see the command line).
  if (perf) process.env.IR_PERF = '1'
  const fullData = join(root, 'build', 'app-data', 'data')
  if (perf && !existsSync(join(fullData, 'manifest.json'))) {
    throw new Error(`e2e set-up: the perf project needs the full data in ${fullData}; build it first (scripts/app/data.mk)`)
  }
  const out = perf ? '.output-perf' : '.output-e2e'
  const site = join(mobile, out, 'public')
  if (process.env.IR_E2E_SKIP_BUILD !== '1') {
    run(perf ? 'generating the perf site' : 'generating the e2e site', 'npx', ['nuxt', 'generate'], {
      cwd: mobile,
      env: {
        IR_BUILD: 'e2e',
        // The app asks no tile server of its own (decision I-99). These tests prove the online layer a build may still be given.
        IR_TILE_URL: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        IR_OUT: out,
        IR_BUNDLED_DATA: perf ? fullData : join(fixtureRoot, 'v1'),
        IR_SERVER_URL: `http://127.0.0.1:${ports.web}`,
        IR_DATA_URL: `http://127.0.0.1:${ports.web}/__data__/`,
        IR_TILE_URL: '',
        // The owner's contact, as the release build is given it (scripts/app/release-aab.sh): the report of a photo, the
        // rules and the privacy notice show it; without it they show the placeholder {contact}.
        OWNER_CONTACT_EMAIL: OWNER_CONTACT,
      },
      log: join(results, 'generate.log'),
      limitMs: 240_000,
    })
  }

  // 3. The Go server.
  const pids: Record<string, number> = {}
  let server: ChildProcess | null = null
  let dbDir: string | null = null
  if (existsSync(join(root, 'server', 'go.mod'))) {
    const bin = join(root, 'build', 'e2e', `rocks-server-${ports.server}`)
    mkdirSync(join(root, 'build', 'e2e'), { recursive: true })
    run('building the server', 'go', ['build', '-o', bin, './cmd/rocks-server'], {
      cwd: join(root, 'server'),
      env: { CGO_ENABLED: '0', GOTOOLCHAIN: 'auto' },
      log: join(results, 'go-build.log'),
      limitMs: 120_000,
    })
    dbDir = mkdtempSync(join(tmpdir(), 'rocks-e2e-'))
    const log = openSync(join(results, 'server.log'), 'w')
    // The server's own command and settings (server/README.md): test mode, a state folder of its own, and each mail
    // written as a file under it, where a test can read the sign-in link.
    mkdirSync(join(dbDir, 'outbox'), { recursive: true })
    const settings: Record<string, string> = {
        ROCKS_ENV: 'test',
        LISTEN: `127.0.0.1:${ports.server}`,
        STATE_DIR: dbDir,
        MAIL_OUTBOX_DIR: join(dbDir, 'outbox'),
        REVIEWER_EMAILS: 'owner-e2e@example.test',
        // Emailed links go through the host, as a phone's would go through the public address (testing.md 4.2 step 3).
        PUBLIC_URL: `http://127.0.0.1:${ports.web}`,
        // Every test is a new install from one address: the limit of five new devices per address would refuse the sixth.
        ROCKS_TEST_UNLIMITED: '1',
        // Photos on, as the live server will run (photos.md 6.7): every signed-in app is told so by E03, so the whole suite
        // runs with the Photos row, own photos and the credit name present. The files go in the run's own folder; the
        // free-space floor is lowered so a nearly full disk on a shared machine cannot fail an upload (the floor itself is
        // SV-PHOTO-08's). The contact address is the one /rules shows.
        PHOTOS_ENABLED: '1',
        PHOTO_DIR: join(dbDir, 'photos'),
        PHOTO_MIN_FREE_MB: '64',
        OWNER_CONTACT_EMAIL: OWNER_CONTACT,
        // Adding a place on as well (new-places.md 4.6), as the live server will run: E03 says places too.
        PLACES_ENABLED: '1',
        // Comments on as well (comments.md 4.7), as the live server will run: E03 says comments too.
        COMMENTS_ENABLED: '1',
    }
    // The pages of places and of shared visits are made from the app's places, unpacked, as on the live server.
    const packed = readdirSync(join(fixtureRoot, 'v1')).find((f) => f.endsWith('.db.gz'))
    if (packed !== undefined) {
      settings.PLACE_PAGES_DB = join(dbDir, 'places.db')
      writeFileSync(settings.PLACE_PAGES_DB, gunzipSync(readFileSync(join(fixtureRoot, 'v1', packed))))
    }
    server = spawn(bin, ['serve'], { cwd: root, stdio: ['ignore', log, log], env: { ...process.env, ...settings } })
    // The server's other commands (places-current and corrections-published, for what goes on the map) run with the same settings.
    process.env.IR_SERVER_BIN = bin
    process.env.IR_SERVER_SETTINGS = JSON.stringify(settings)
    pids.server = server.pid as number
    await waitUntil('the server', 20_000, async () => (await fetch(`http://127.0.0.1:${ports.server}/v1/health`)).ok)
  }

  // 4. The static host (in this process; the tests reach it over HTTP).
  const host: RunningHost = await startHost({ port: ports.web, siteRoot: site, dataRoot: fixtureRoot, serverPort: server ? ports.server : 0 })
  pids.host = process.pid
  writeFileSync(join(results, 'ports.json'), JSON.stringify(ports))
  writeFileSync(PIDS_FILE, JSON.stringify(pids))
  process.env.IR_PORT_WEB = String(ports.web)
  process.env.IR_PORT_SERVER = String(ports.server)
  process.env.IR_OWNER_CONTACT = OWNER_CONTACT
  // Where the server writes each mail as a file (mail.ts reads it) and its state folder, for the signed-in tests.
  if (dbDir) {
    process.env.IR_MAIL_DIR = join(dbDir, 'outbox')
    process.env.IR_STATE_DIR = dbDir
  }

  return async () => {
    await host.close()
    if (server && server.pid) {
      server.kill('SIGTERM')
    }
    if (dbDir) rmSync(dbDir, { recursive: true, force: true })
    rmSync(PIDS_FILE, { force: true })
  }
}
