import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// One version for everything: the root VERSION file.
const version = readFileSync(fileURLToPath(new URL('../VERSION', import.meta.url)), 'utf8').trim()
// The shared code is used from source: '@rocks/core' is core/src/index.ts and '@rocks/core/<area>' is core/src/<area>.
const core = fileURLToPath(new URL('../core/src', import.meta.url))

// A single-page app built to static files, which Capacitor puts inside the Android project.
export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  ssr: false,
  srcDir: 'app/',
  devtools: { enabled: false },
  modules: ['@pinia/nuxt'],
  alias: { '@rocks/core': core },
  css: ['~/assets/main.css'],
  app: {
    head: {
      title: 'Interesting Rocks',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' }],
    },
  },
  experimental: { entryImportMap: false }, // older WebViews
  build: { transpile: ['ir-alerts', 'ir-data'] },
  vite: {
    define: { __APP_VERSION__: JSON.stringify(version) },
    optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  },
})
