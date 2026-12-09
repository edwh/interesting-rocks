import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CapacitorConfig } from '@capacitor/cli'

// The Capacitor CLI compiles this file to CommonJS, so it reads the VERSION file and app-identity.json itself
// (architecture.md 11.4; mobile/package.json has no "type": "module"). The build kind comes from IR_BUILD as in
// nuxt.config.ts: debug and e2e builds allow WebView debugging and log, a release build does neither.
const version = readFileSync(join(__dirname, '..', 'VERSION'), 'utf8').trim()
const identity = JSON.parse(readFileSync(join(__dirname, 'app-identity.json'), 'utf8')) as {
  name: string
  appId: string
  websiteUrl: string
}
const build = process.env.IR_BUILD ?? 'debug'
const release = build === 'release'
// The advertising plugin (decision I-38) is never in Capacitor's own list of plugins, on either platform, so no
// generated file (capacitor.settings.gradle, capacitor.build.gradle, capacitor.plugins.json, the iPhone's package list)
// ever names it. On Android the app's build.gradle adds it by hand to the builds that carry the advertising kit (a debug
// build, and a release build given the AdMob ids) and MainActivity registers it there; every other build has no trace of
// it. The iPhone and iPad app never takes it: Google's kit stops an iPhone app at start unless Info.plist names an AdMob
// application id, and the iPhone app shows no network adverts.
const AD_PLUGIN = '@capacitor-community/admob'
const pkg = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
const plugins = Object.keys(pkg.dependencies).filter((d) => d !== AD_PLUGIN)

const config: CapacitorConfig = {
  appId: identity.appId,
  appName: identity.name,
  webDir: `${process.env.IR_OUT ?? '.output'}/public`,
  server: { androidScheme: 'https' },
  android: {
    // Identifies the app to map-tile servers and our own server, as their usage policies ask.
    appendUserAgent: `InterestingRocks/${version} (+${identity.websiteUrl})`,
    allowMixedContent: false,
    webContentsDebuggingEnabled: !release,
    loggingBehavior: release ? 'none' : 'debug',
    includePlugins: plugins,
  },
  // The iPhone (decision I-22): the same identification and the same debug rules. The page keeps itself clear of the
  // notch and the home bar with env(safe-area-inset-*), so the web view is not inset natively ('never').
  ios: {
    appendUserAgent: `InterestingRocks/${version} (+${identity.websiteUrl})`,
    webContentsDebuggingEnabled: !release,
    loggingBehavior: release ? 'none' : 'debug',
    contentInset: 'never',
    includePlugins: plugins,
  },
  plugins: {
    // The window is edge to edge; the WebView itself is kept clear of the system bars natively, and the page reads
    // env(safe-area-inset-*) only through the --safe-* variables (a doubled inset was the reference app's bug).
    // CapacitorHttp is deliberately not configured: the global patch stays off (D-ARCH-05).
    SystemBars: { insetsHandling: 'native', initialViewportFitValueHint: 'cover' },
    // iPhone only (I-22): the databases live in Library/CapacitorDatabase, which the plugin creates excluded from iCloud
    // backup, and the iPhone installer writes the places there (mobile/app/lib/adapters/storage/iosInstaller.ts). Without
    // it they would be in Documents and backed up. Android ignores the key.
    CapacitorSQLite: { iosDatabaseLocation: 'Library/CapacitorDatabase' },
  },
}
export default config
