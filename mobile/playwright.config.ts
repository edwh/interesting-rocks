import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import { pickPorts, repoRoot } from './e2e/ports.mjs'

const root = repoRoot()
const { web, server } = pickPorts(root)
const db = join(tmpdir(), `rocks-e2e-${server}.db`)

// The generated site is served by a small static server that proxies /v1/ to the real Go server.
// Both are started here and never reused: a stale server must not be able to make a test pass.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.pw.ts',
  workers: 1,
  fullyParallel: false,
  timeout: 30000,
  reporter: process.env.CI ? [['list'], ['junit', { outputFile: '../test-results/e2e/junit.xml' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${web}`,
    headless: true,
    // An empty DISPLAY keeps Chromium from trying the Windows X server this machine exports.
    launchOptions: { env: { ...process.env, DISPLAY: '' } },
  },
  webServer: [
    {
      command: `rm -f "${db}" "${db}-wal" "${db}-shm"; cd ../server && CGO_ENABLED=0 go build -o bin/rocks-server ./cmd/rocks-server && LISTEN=127.0.0.1:${server} ROCKS_DB="${db}" ./bin/rocks-server`,
      url: `http://127.0.0.1:${server}/v1/health`,
      reuseExistingServer: false,
      timeout: 120000,
    },
    {
      command: `node e2e/serve.mjs ${web} ${server}`,
      url: `http://127.0.0.1:${web}/`,
      reuseExistingServer: false,
      timeout: 30000,
    },
  ],
})
