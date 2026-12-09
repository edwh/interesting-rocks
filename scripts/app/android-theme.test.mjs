// The Android theme the app runs in after the splash (mobile/android/app/src/main/res). Capacitor 8's SystemBars plugin
// paints the window's decor view, which shows behind the status bar while the WebView is kept clear of it, with the
// theme's android:windowBackground read as a colour (SystemBars.setStyle, getThemeColor). In 0.2.0 that attribute
// named the splash drawable, which is not a colour, and the status bar area came out black over the app's light pages.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RES = join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'res')
const tokens = JSON.parse(readFileSync(join(ROOT, 'mobile', 'app', 'assets', 'tokens.json'), 'utf8'))

/** The items of one <style name="..."> in styles.xml, as a map of item name to value. */
function styleItems(name) {
  const xml = readFileSync(join(RES, 'values', 'styles.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const m = new RegExp(`<style name="${name.replace(/\./g, '\\.')}"[^>]*>([\\s\\S]*?)</style>`).exec(xml)
  assert.ok(m, `styles.xml has no style ${name}`)
  return Object.fromEntries([...m[1].matchAll(/<item name="([^"]+)">([^<]*)<\/item>/g)].map((x) => [x[1], x[2].trim()]))
}

/** The value of <color name="..."> in a values folder. */
function color(folder, name) {
  const xml = readFileSync(join(RES, folder, 'colors.xml'), 'utf8')
  const m = new RegExp(`<color name="${name}">([^<]+)</color>`).exec(xml)
  assert.ok(m, `${folder}/colors.xml has no colour ${name}`)
  return m[1].trim().toLowerCase()
}

test('ST-THEME-01 after the splash the window background is a colour, the page colour of the app, so the status bar area matches the light pages and is never black', () => {
  const running = styleItems('AppTheme.NoActionBar')
  assert.equal(running['android:windowBackground'], '@color/app_page', 'the running theme names a colour, not the splash drawable')
  assert.equal(color('values', 'app_page'), tokens.themes.light.bg)
  // A phone in dark mode gets the dark page colour (the theme is DayNight, and the pages follow the phone's mode).
  assert.equal(color('values-night', 'app_page'), tokens.themes.dark.bg)
})

test('ST-THEME-02 the splash itself is unchanged: the launch theme still draws the logo\'s flat colour with the icon', () => {
  const launch = styleItems('AppTheme.NoActionBarLaunch')
  assert.equal(launch['windowSplashScreenBackground'], '@color/ic_launcher_background')
  assert.equal(launch['windowSplashScreenAnimatedIcon'], '@drawable/splash_icon')
  assert.equal(launch['android:windowBackground'], '@drawable/splash')
})
