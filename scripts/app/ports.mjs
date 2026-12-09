#!/usr/bin/env node
// The one place the browser tests, the emulator scripts and the Makefile choose their ports (testing.md 4.1).
// Everything this project starts stays inside 7400 to 7499 (brief N).
//
//   node scripts/app/ports.mjs --env     prints IR_PORT_WEB=7410 and the other five, for a shell
//   node scripts/app/ports.mjs --json    prints the same as JSON
//
// The main checkout gets 7410 to 7415. Any other checkout (a worktree, a copy) gets 7420 + 6 * slot, where
// slot is the first eight hex digits of the sha1 of its absolute path, modulo 13, so the highest port is 7497.
// IR_PORT_BASE moves the block of six; it must leave all six inside 7400 to 7499.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const NAMES = ['web', 'server', 'smtp', 'spare', 'emu-server', 'emu-smtp']
export const MAIN_BASE = 7410
export const OTHER_BASE = 7420
export const LOW = 7400
export const HIGH = 7499

export function slotOf(root) {
  return parseInt(createHash('sha1').update(root).digest('hex').slice(0, 8), 16) % 13
}

function block(base) {
  return Object.fromEntries(NAMES.map((n, i) => [n, base + i]))
}

/** The six ports for a checkout. `main` says whether it is the main checkout of the repository. */
export function pickPorts({ root, main, env = process.env }) {
  const given = env.IR_PORT_BASE
  if (given !== undefined && given !== '') {
    const base = Number(given)
    if (!Number.isInteger(base) || base < LOW || base + NAMES.length - 1 > HIGH) {
      throw new Error(`IR_PORT_BASE=${given} is refused: the block of ${NAMES.length} must lie inside ${LOW} to ${HIGH}`)
    }
    return block(base)
  }
  return block(main ? MAIN_BASE : OTHER_BASE + 6 * slotOf(root))
}

/** True when `git rev-parse --git-dir` equals `--git-common-dir`: the main checkout, not a linked worktree. */
export function isMainCheckout(cwd) {
  const git = (arg) => execFileSync('git', ['rev-parse', arg], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return realpathSync(join(cwd, git('--git-dir'))) === realpathSync(join(cwd, git('--git-common-dir')))
  } catch {
    return false
  }
}

/** The repository root: two folders above scripts/app. */
export function repoRoot() {
  return realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..'))
}

export function portsForThisCheckout(env = process.env) {
  const root = repoRoot()
  return pickPorts({ root, main: isMainCheckout(root), env })
}

/** Who has a port, for the error message: best effort, empty when it cannot be found. */
function ownerOf(port) {
  try {
    const out = execFileSync('ss', ['-ltnpH', `sport = :${port}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const m = /users:\(\("([^"]+)",pid=(\d+)/.exec(out)
    return m ? `${m[1]} (pid ${m[2]})` : ''
  } catch {
    return ''
  }
}

/** Rejects at once if any port is taken; never picks another one. */
export async function checkFree(ports) {
  for (const [name, port] of Object.entries(ports)) {
    await new Promise((resolve, reject) => {
      const srv = createServer()
      srv.once('error', (e) => {
        if (e.code === 'EADDRINUSE') {
          const who = ownerOf(port)
          reject(new Error(`port ${port} (${name}) is already in use${who ? ` by ${who}` : ''}; stop it or set IR_PORT_BASE`))
        } else reject(e)
      })
      srv.listen(port, '127.0.0.1', () => srv.close(() => resolve()))
    })
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ports = portsForThisCheckout()
  if (process.argv.includes('--json')) console.log(JSON.stringify(ports))
  else if (process.argv.includes('--env')) {
    for (const [name, port] of Object.entries(ports)) console.log(`IR_PORT_${name.toUpperCase().replace('-', '_')}=${port}`)
  } else {
    console.error('usage: node scripts/app/ports.mjs --env | --json')
    process.exit(2)
  }
}
