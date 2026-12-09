import { defineConfig } from '@playwright/test'
import { readPorts } from './e2e/support/ports'

// Browser tests run the real generated site against the real Go server, started by globalSetup on the ports of
// scripts/app/ports.mjs (testing.md section 4). One worker, no retries: a flaky test is a bug, in CI too.
const ports = readPorts()

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: './e2e/support/globalSetup.ts',
  globalTeardown: './e2e/support/globalTeardown.ts',
  reporter: [['list'], ['junit', { outputFile: '../test-results/e2e/junit.xml' }]],
  projects: [{ name: 'e2e', testIgnore: '**/perf.e2e.ts' }, { name: 'perf', testMatch: '**/perf.e2e.ts' }],
  use: {
    baseURL: `http://127.0.0.1:${ports.web}`,
    viewport: { width: 412, height: 860 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // On this machine DISPLAY names a Windows X server; with it set, headless Chromium never fires
    // requestAnimationFrame and Playwright's actionability wait blocks for ever (D-TEST-05).
    launchOptions: { env: { ...process.env, DISPLAY: '' } },
  },
})
