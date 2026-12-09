import { defineConfig } from '@playwright/test'

// The tests run against the generated site (npm run generate, which npm test does first), served by e2e/serve.mjs the way
// the web server will serve it. Ports 7480 to 7489 only. Nothing leaves the machine: the tile and photo hosts are
// answered by the tests themselves (e2e/helpers.ts).
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.pw.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 2,
  retries: 0,
  reporter: [['list']],
  webServer: { command: 'node e2e/serve.mjs', url: 'http://127.0.0.1:7480/', reuseExistingServer: true, env: { PORT: '7480' } },
  use: {
    baseURL: 'http://127.0.0.1:7480',
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    // Headless Chromium never fires requestAnimationFrame when DISPLAY names an X server it cannot use (WSL's), so
    // Playwright's wait for a stable element would never end. Headless needs no display.
    launchOptions: { env: { ...process.env, DISPLAY: '' } as Record<string, string> },
  },
})
