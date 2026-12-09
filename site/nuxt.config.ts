// The public website of Interesting Rocks: what the app does, where to get it, a reduced copy of the web map,
// and the credits. Static: `npm run generate` writes .output/public (or SITE_OUT_DIR), which a web server serves.
export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: false },
  telemetry: false,
  // nuxt 4.6.3 with the vite that npm resolves today fails the server build on this import unless it is bundled
  build: { transpile: ['unctx'] },
  css: ['~/assets/generated/tokens.css', '~/assets/site.css'],
  runtimeConfig: {
    public: {
      // THE ONE VALUE: the Google Play address of the Android app. Empty until the app is public on Google Play.
      // Set it in the build with NUXT_PUBLIC_ANDROID_STORE_URL=https://play.google.com/store/apps/details?id=...
      // (site/README.md, "Setting the Google Play address").
      androidStoreUrl: '',
    },
  },
  app: {
    head: {
      htmlAttrs: { lang: 'en-GB' },
      title: 'Interesting Rocks',
      meta: [{ name: 'theme-color', content: '#a5442b' }],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32.png' },
        { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/favicon-192.png' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        // the app's fonts, bundled with the site (nothing comes from a font service)
        { rel: 'stylesheet', href: '/fonts/fonts.css' },
      ],
    },
  },
  nitro: {
    // SITE_OUT_DIR builds a second copy elsewhere (the tests use it); nitro empties the whole output folder it is given
    output: process.env.SITE_OUT_DIR ? { dir: process.env.SITE_OUT_DIR, publicDir: `${process.env.SITE_OUT_DIR}/public`, serverDir: `${process.env.SITE_OUT_DIR}/server` } : {},
    prerender: { routes: ['/', '/map/', '/credits/', '/not-found/'], crawlLinks: true, failOnError: true,
      // these belong to the app's own server (the web server sends them there), not to this site
      ignore: ['/privacy', '/account', '/signin', '/review', '/v1', '/data', '/.well-known'],
    },
  },
})
