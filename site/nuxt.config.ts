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
      // The Android call (site/README.md, "The Android call"). With neither value set, the call asks to join the beta by
      // email, as today. NUXT_PUBLIC_ANDROID_BETA_URL=https://play.google.com/... (a public join link for the beta)
      // makes it "Join the Android beta". NUXT_PUBLIC_ANDROID_STORE_URL=https://play.google.com/store/apps/details?id=...
      // (the app public on Google Play) makes it the store link, and wins if both are set.
      androidStoreUrl: '',
      androidBetaUrl: '',
      // The iPhone call (site/README.md, "The iPhone call"), independent of the Android call. Unset, it says "iPhone app
      // to follow". NUXT_PUBLIC_IOS_BETA_URL=https://testflight.apple.com/join/<code> makes it "Join the iPhone and iPad
      // beta"; anything else is ignored. NUXT_PUBLIC_IOS_STORE_URL=https://apps.apple.com/[<country>/]app/[<name>/]id<digits>
      // (the app on the App Store) makes it the store link, and wins over the TestFlight link.
      iosBetaUrl: '',
      iosStoreUrl: '',
      // Geograph photos on Society cards (app/lib/map/geograph.ts). Geograph asks a public web page to send its domain
      // name as the API key; NUXT_PUBLIC_GEOGRAPH_KEY, or scripts/site/geograph-key.txt for a published build. Empty: no
      // lookups, and the card links to the photo page.
      geographKey: '',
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
    prerender: { routes: ['/', '/map/', '/credits/', '/support/', '/not-found/'], crawlLinks: true, failOnError: true,
      // these belong to the app's own server (the web server sends them there), not to this site
      ignore: ['/privacy', '/account', '/signin', '/review', '/v1', '/data', '/.well-known'],
    },
  },
})
