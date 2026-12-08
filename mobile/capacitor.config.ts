import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CapacitorConfig } from '@capacitor/cli'

// The Capacitor CLI compiles this file to CommonJS, so mobile/package.json has no "type": "module".
const version = readFileSync(join(__dirname, '..', 'VERSION'), 'utf8').trim()

const config: CapacitorConfig = {
  appId: 'io.github.edwh.interestingrocks',
  appName: 'Interesting Rocks',
  webDir: '.output/public',
  android: {
    // Identifies the app to map-tile servers and our own server, as their usage policies ask.
    appendUserAgent: `InterestingRocks/${version}`,
  },
  plugins: {
    // The window is edge to edge; the WebView itself is kept clear of the system bars, and the page reads
    // env(safe-area-inset-*) for anything that must reach under them.
    SystemBars: { insetsHandling: 'native', initialViewportFitValueHint: 'cover' },
  },
}
export default config
