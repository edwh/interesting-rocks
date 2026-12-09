import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// The plugin's own unit tests (the browser fallback). Run from mobile/:
//   npx vitest run --config plugins/ir-alerts/vitest.config.ts
// The app's vitest.config.ts includes only app/**; adding 'plugins/ir-alerts/src/**/*.test.ts' to its `include` would
// fold these into `npm test` (listed under needsFromOthers).
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: {
    alias: { '@rocks/core': fileURLToPath(new URL('../../../core/src', import.meta.url)) },
  },
  test: { environment: 'happy-dom', include: ['src/**/*.test.ts'] },
})
