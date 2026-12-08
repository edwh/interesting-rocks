// Ports for the browser tests. Everything this project starts stays inside 7400 to 7499.
//   the main checkout: web 7410, Go server 7411
//   any other checkout (a worktree, a copy): a pair hashed from its path, inside 7420 to 7499
// E2E_WEB_PORT and E2E_SERVER_PORT override both (CI sets them).
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MAIN_CHECKOUT = '/home/edward/goldsworthy-map'

export function pickPorts(root, env = process.env) {
  if (env.E2E_WEB_PORT && env.E2E_SERVER_PORT) {
    return { web: Number(env.E2E_WEB_PORT), server: Number(env.E2E_SERVER_PORT) }
  }
  if (root === MAIN_CHECKOUT) return { web: 7410, server: 7411 }
  // 40 pairs: 7420/7421, 7422/7423, ... 7498/7499
  const n = createHash('sha256').update(root).digest().readUInt32BE(0) % 40
  return { web: 7420 + 2 * n, server: 7421 + 2 * n }
}

export function repoRoot() {
  return realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..'))
}
