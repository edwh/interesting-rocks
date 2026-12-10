// The server the signed-in emulator scenarios use (EM-ALERT-05): the repository's own Go server, built here and started
// in test mode on this machine's loopback, where the emulator reaches it as 10.0.2.2. The store reviewer's address is
// set, so signing in needs no mail (server.md S-35). Never the live server. run-all.mjs starts it before the scenarios
// and stops it after them; a scenario run on its own expects it running (or IR_TEST_SERVER naming another test server).
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from './emu.mjs'
import { checkFree } from '../../ports.mjs'

/** The port lib/alerts.mjs's TEST_SERVER names (http://10.0.2.2:7456/). */
export const TEST_SERVER_PORT = 7456

/** Who reviews photos on the test server, and the contact address its pages show (both invented, never mailed). */
export const PHOTO_REVIEWER = 'emulator.photo.reviewer@example.invalid'
export const CONTACT = 'emulator.contact@example.invalid'

/**
 * The server's settings (server/README.md). Only ports 7440 to 7459 are this runner's to use. Photos are on (photos.md
 * 6.7), as on the live server once they are released, so the app is told `features.photos` and every scenario runs with
 * the Photos row; the photos are kept in the run's own temporary folder.
 */
export function serverEnv({ port, stateDir, reviewEmail }) {
  if (!Number.isInteger(port) || port < 7440 || port > 7459) throw new Error(`the test server's port must be from 7440 to 7459, not ${port}`)
  return {
    ROCKS_ENV: 'test',
    LISTEN: `127.0.0.1:${port}`,
    STATE_DIR: stateDir,
    MAIL_OUTBOX_DIR: join(stateDir, 'outbox'),
    REVIEW_EMAIL: reviewEmail,
    // The scenarios install and sign in again and again from one address.
    ROCKS_TEST_UNLIMITED: '1',
    SMTP_ADDR: '',
    PHOTOS_ENABLED: '1',
    PHOTO_DIR: join(stateDir, 'photos'),
    // The temporary folder's disk is shared with everything else on this machine: the floor is kept small.
    PHOTO_MIN_FREE_MB: '256',
    // Adding places (new-places.md 4.6), as on the live server once released.
    PLACES_ENABLED: '1',
    // Comments (comments.md 4.7), as on the live server once released.
    COMMENTS_ENABLED: '1',
    // The address the server writes into its mails (sign-in links, the review link) and its public photo addresses: the
    // one the emulator reaches it at. The scenarios read the token out of a mail and use it from this machine.
    PUBLIC_URL: `http://10.0.2.2:${port}`,
    REVIEWER_EMAILS: PHOTO_REVIEWER,
    OWNER_CONTACT_EMAIL: CONTACT,
  }
}

/** Where a test server keeps its state: its database and the photos' copies (for the photo scenarios to read). */
export const serverFiles = (stateDir) => ({ db: join(stateDir, 'rocks.db'), photos: join(stateDir, 'photos', 'files') })

/**
 * Builds the server and starts it. Returns { url, log, close(), stateDir }. Throws when the port is taken (it never takes
 * another), when the build fails, or when the server does not answer /v1/health within 30 s.
 */
export async function startTestServer({ port = TEST_SERVER_PORT, reviewEmail }) {
  await checkFree({ 'test server': port })
  const outDir = join(ROOT, 'build', 'emulator')
  mkdirSync(outDir, { recursive: true })
  const bin = join(outDir, `rocks-server-${port}`)
  const built = spawnSync('go', ['build', '-o', bin, './cmd/rocks-server'], {
    cwd: join(ROOT, 'server'),
    env: { ...process.env, CGO_ENABLED: '0', GOTOOLCHAIN: 'auto' },
    encoding: 'utf8',
    timeout: 300_000,
  })
  if (built.status !== 0) throw new Error(`building the test server failed: ${(built.stderr || built.stdout || '').trim().slice(-800)}`)
  const stateDir = mkdtempSync(join(tmpdir(), 'rocks-emu-'))
  mkdirSync(join(stateDir, 'outbox'), { recursive: true })
  const log = join(outDir, 'test-server.log')
  const out = openSync(log, 'w')
  const child = spawn(bin, ['serve'], { cwd: ROOT, stdio: ['ignore', out, out], env: { ...process.env, ...serverEnv({ port, stateDir, reviewEmail }) } })
  let exited = false
  child.once('exit', () => {
    exited = true
  })
  const close = async () => {
    if (!exited) {
      child.kill('SIGTERM')
      await new Promise((r) => {
        const t = setTimeout(() => {
          if (!exited) child.kill('SIGKILL')
          r()
        }, 5000)
        child.once('exit', () => {
          clearTimeout(t)
          r()
        })
      })
    }
    rmSync(stateDir, { recursive: true, force: true })
  }
  const deadline = Date.now() + 30_000
  for (;;) {
    if (exited) {
      await close()
      throw new Error(`the test server stopped at start (see ${log})`)
    }
    try {
      if ((await fetch(`http://127.0.0.1:${port}/v1/health`)).ok) break
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      await close()
      throw new Error(`the test server did not answer within 30 s (see ${log})`)
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  return { url: `http://127.0.0.1:${port}/`, log, close, stateDir }
}
