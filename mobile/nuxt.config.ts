import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBuildInfo } from './build-info.mjs'

const info = readBuildInfo()
// The shared code is used from source: '@rocks/core' is core/src/index.ts and '@rocks/core/<area>' is core/src/<area>.
const core = fileURLToPath(new URL('../core/src', import.meta.url))
const bundled = info.bundledData === '' ? '' : resolve(process.cwd(), info.bundledData)
if (bundled !== '' && !existsSync(bundled)) throw new Error(`IR_BUNDLED_DATA "${info.bundledData}" does not exist`)

// A single-page app built to static files, which Capacitor puts inside the Android project (architecture.md 7.1, 11).
export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  ssr: false,
  srcDir: 'app/',
  devtools: { enabled: false },
  modules: ['@pinia/nuxt'],
  alias: { '@rocks/core': core },
  // Components keep their file names as tag names (<BottomSheet>, <PlaceCard>), whatever folder they sit in.
  components: [{ path: '~/components', pathPrefix: false }],
  // Hash router: no server rewrite rule is needed on the Capacitor server, the test host or any static host (7.1).
  router: { options: { hashMode: true } },
  // The tokens, the bundled fonts, then the app's own rules (ux.md section A).
  css: ['~/assets/tokens.css', '~/assets/fonts/fonts.css', '~/assets/app.css'],
  // The page that shows "Starting" before Vue mounts and prints a start-up error instead of a blank screen (6.1 step 0).
  spaLoadingTemplate: true,
  app: {
    head: {
      title: 'Interesting Rocks',
      htmlAttrs: { lang: 'en-GB' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'color-scheme', content: 'light dark' },
      ],
    },
  },
  experimental: { entryImportMap: false }, // older WebViews
  build: { transpile: ['ir-alerts', 'ir-data'] },
  nitro: {
    output: { dir: info.out, publicDir: `${info.out}/public` },
    // A bundled snapshot elsewhere than mobile/public/data/snapshot (the browser tests bundle the fixture data).
    publicAssets: bundled === '' ? [] : [{ dir: bundled, baseURL: '/data/snapshot', maxAge: 0 }],
  },
  vite: {
    define: {
      __APP_VERSION__: JSON.stringify(info.version),
      __IR_BUILD__: JSON.stringify(info.build),
      __IR_VERSION_CODE__: JSON.stringify(info.versionCode),
      __IR_GIT_DESCRIBE__: JSON.stringify(info.gitDescribe),
      __IR_APP_ID__: JSON.stringify(info.appId),
      __IR_SCHEME__: JSON.stringify(info.scheme),
      __IR_WEBSITE_URL__: JSON.stringify(info.websiteUrl),
      __IR_SERVER_URL__: JSON.stringify(info.serverUrl),
      __IR_DATA_URL__: JSON.stringify(info.dataUrl),
      __IR_TILE_URL__: JSON.stringify(info.tileUrl),
      __IR_AD_BANNER_UNIT__: JSON.stringify(info.adBannerUnit),
      __IR_AD_BANNER_UNIT_IOS__: JSON.stringify(info.adBannerUnitIos),
    },
    optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
    server: { fs: { allow: ['..'] } },
  },
})
