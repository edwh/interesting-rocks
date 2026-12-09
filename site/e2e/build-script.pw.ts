import { expect, test } from '@playwright/test'
import { rmSync } from 'node:fs'
import { runScript, scriptCopy } from './helpers'

// AS-04: how scripts/site/build-site.sh chooses the calls' states for a build made to be published (site/README.md,
// "The Android call" and "The iPhone call"): from scripts/site/android-store-url.txt and ios-store-url.txt when they hold
// one valid address of their kind; an address given in the environment wins; an invalid file is named and not used; a
// --test build reads no file. Each case runs the script with --dry-run (it says the values and builds nothing) in a
// scratch copy outside the repository, so no file is left in it. The full build from the files is AS-05 (home.pw.ts).
const PLAY_URL = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
const OTHER_PLAY = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks&hl=en_GB'
const AS_URL = 'https://apps.apple.com/gb/app/interesting-rocks/id6740000001'
const OTHER_AS = 'https://apps.apple.com/app/id6740000002'
const TF_URL = 'https://testflight.apple.com/join/E3jkHER4'
const NAMES = ['NUXT_PUBLIC_ANDROID_STORE_URL', 'NUXT_PUBLIC_ANDROID_BETA_URL', 'NUXT_PUBLIC_IOS_STORE_URL', 'NUXT_PUBLIC_IOS_BETA_URL']

/** The values a build would use, from the script's --dry-run: a name with no value is not set. */
function choose(files: Record<string, string>, env: Record<string, string> = {}, args: string[] = []) {
  const dir = scriptCopy(files)
  try {
    const r = runScript(dir, ['--dry-run', ...args], env)
    expect(r.status, r.err).toBe(0)
    const values: Record<string, string> = {}
    for (const m of r.out.matchAll(/^ {2}(NUXT_PUBLIC_[A-Z_]+)=(.*)$/gm)) values[m[1] as string] = m[2] as string
    for (const n of NAMES) expect(r.out, n).toMatch(new RegExp(`^ {2}${n}( is not set|=)`, 'm'))
    expect(r.out).not.toContain('generating')
    return { values, err: r.err }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test.describe('the build script chooses the calls from the committed address files', () => {
  test('AS-04 a published build takes each store address from its file when it is valid, the environment wins, an invalid file is refused, and --test reads none [REQ-19]', () => {
    // no file: the Android beta link to the app's Play page, as before, and nothing else
    let c = choose({})
    expect(c.values).toEqual({ NUXT_PUBLIC_ANDROID_BETA_URL: PLAY_URL })
    expect(c.err).toBe('')

    // each file alone, one line (spaces and the line end are ignored)
    c = choose({ 'android-store-url.txt': `${PLAY_URL}\n` })
    expect(c.values).toEqual({ NUXT_PUBLIC_ANDROID_STORE_URL: PLAY_URL })
    expect(c.err).toBe('')
    c = choose({ 'ios-store-url.txt': ` ${AS_URL} \n` })
    expect(c.values).toEqual({ NUXT_PUBLIC_ANDROID_BETA_URL: PLAY_URL, NUXT_PUBLIC_IOS_STORE_URL: AS_URL })
    expect(c.err).toBe('')

    // both, beside the TestFlight file (the App Store link wins in the site itself)
    c = choose({ 'android-store-url.txt': PLAY_URL, 'ios-store-url.txt': AS_URL, 'ios-beta-url.txt': TF_URL })
    expect(c.values).toEqual({ NUXT_PUBLIC_ANDROID_STORE_URL: PLAY_URL, NUXT_PUBLIC_IOS_STORE_URL: AS_URL, NUXT_PUBLIC_IOS_BETA_URL: TF_URL })

    // an invalid file is named, said to be not used, and the state stays as it would be with no file
    for (const bad of ['https://play.google.com/apps/testing/io.github.edwh.interestingrocks', `${PLAY_URL}\n${PLAY_URL}\n`, 'http://play.google.com/store/apps/details?id=a.b', AS_URL, '']) {
      c = choose({ 'android-store-url.txt': bad })
      expect(c.values, bad).toEqual({ NUXT_PUBLIC_ANDROID_BETA_URL: PLAY_URL })
      expect(c.err, bad).toContain('scripts/site/android-store-url.txt does not hold one Google Play store address')
      expect(c.err, bad).toContain('not used')
    }
    for (const bad of [TF_URL, `${AS_URL}\n${AS_URL}\n`, 'https://apps.apple.com/gb/app/interesting-rocks/id6740000001?mt=8', PLAY_URL, '']) {
      c = choose({ 'ios-store-url.txt': bad, 'ios-beta-url.txt': TF_URL })
      expect(c.values, bad).toEqual({ NUXT_PUBLIC_ANDROID_BETA_URL: PLAY_URL, NUXT_PUBLIC_IOS_BETA_URL: TF_URL })
      expect(c.err, bad).toContain('scripts/site/ios-store-url.txt does not hold one App Store address')
      expect(c.err, bad).toContain('not used')
    }

    // an address in the environment wins over the file, and so does a state chosen there (an empty Android beta value is
    // the by-invitation state; a TestFlight link set by hand is a beta build)
    const files = { 'android-store-url.txt': PLAY_URL, 'ios-store-url.txt': AS_URL }
    c = choose(files, { NUXT_PUBLIC_ANDROID_STORE_URL: OTHER_PLAY, NUXT_PUBLIC_IOS_STORE_URL: OTHER_AS })
    expect(c.values).toEqual({ NUXT_PUBLIC_ANDROID_STORE_URL: OTHER_PLAY, NUXT_PUBLIC_IOS_STORE_URL: OTHER_AS })
    c = choose(files, { NUXT_PUBLIC_ANDROID_BETA_URL: '', NUXT_PUBLIC_IOS_BETA_URL: TF_URL })
    expect(c.values).toEqual({ NUXT_PUBLIC_ANDROID_BETA_URL: '', NUXT_PUBLIC_IOS_BETA_URL: TF_URL })

    // a --test build reads no file and sets nothing
    c = choose({ ...files, 'ios-beta-url.txt': TF_URL }, {}, ['--test'])
    expect(c.values).toEqual({})
    expect(c.err).toBe('')
  })
})
