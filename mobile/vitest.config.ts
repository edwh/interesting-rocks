import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const version = readFileSync(fileURLToPath(new URL('../VERSION', import.meta.url)), 'utf8').trim()

// Unit tests sit beside the code as x.test.ts (testing.md 2.1). Browser tests are e2e/**/*.e2e.ts and belong to
// Playwright, so the two runners never meet. The build-time constants are given fixed test values.
export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __IR_BUILD__: JSON.stringify('debug'),
    __IR_SERVER_URL__: JSON.stringify(''),
    __IR_DATA_URL__: JSON.stringify(''),
    __IR_TILE_URL__: JSON.stringify(''),
    __IR_GIT_DESCRIBE__: JSON.stringify('test'),
    __IR_VERSION_CODE__: JSON.stringify(10000),
    __IR_APP_ID__: JSON.stringify('io.github.edwh.interestingrocks'),
    __IR_SCHEME__: JSON.stringify('interestingrocks'),
    __IR_WEBSITE_URL__: JSON.stringify(''),
    __IR_AD_BANNER_UNIT__: JSON.stringify(''),
    __IR_AD_BANNER_UNIT_IOS__: JSON.stringify(''),
  },
  resolve: {
    alias: {
      '@rocks/core': fileURLToPath(new URL('../core/src', import.meta.url)),
      '~': fileURLToPath(new URL('./app', import.meta.url)),
      // the build's virtual module of the privacy notice and the owner's contact (modules/privacy.ts)
      '#rocks-privacy': fileURLToPath(new URL('./test-stubs/rocks-privacy.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'happy-dom',
    // A phone's window, as the browser tests use: the layout follows the window's size (ux.md 1.5), and happy-dom's own
    // default (1024 by 768) would be a wide one. Tests of the wide layout set the size they need.
    environmentOptions: { happyDOM: { width: 412, height: 860 } },
    // The browser tests themselves are e2e/**/*.e2e.ts (Playwright); the harness code under e2e/support has its own unit tests.
    // The ir-alerts plugin's browser fallback is tested beside its source (plugins/ir-alerts/src).
    include: ['app/**/*.test.ts', 'e2e/support/**/*.test.ts', 'plugins/ir-alerts/src/**/*.test.ts'],
    exclude: ['e2e/**/*.e2e.ts', 'node_modules/**'],
  },
})
