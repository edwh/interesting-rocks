import { expect, test } from '@playwright/test'

// The iPhone call (site/README.md, "The iPhone call"): "iPhone app to follow" until a TestFlight join link is set, then a
// link to the iPhone and iPad beta, with a sentence on what to do, and the App Store link once that is set (it wins). It
// is independent of the Android call's state. The builds with the links set are in home.pw.ts (TF-03, TF-04, AS-02,
// AS-03, AS-05), beside the Android call's: builds of the site in two workers at once would meet on Nuxt's build lock,
// and the tests of one file run one after another.
const TF_URL = 'https://testflight.apple.com/join/E3jkHER4'
const STORE_URL = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
const BETA_URL = 'https://play.google.com/apps/testing/io.github.edwh.interestingrocks'
// The App Store address of an app (AS-01 to AS-05): a made-up id, of the form Apple gives.
const AS_URL = 'https://apps.apple.com/gb/app/interesting-rocks/id6740000001'

test.describe('the iPhone call and the lines that name the apps', () => {
  test('TF-01 the iPhone call is a link only for a TestFlight join address, and the lines say what is true in every pair of states [REQ-19][REQ-20]', async () => {
    const { androidCall, iosCall, eyebrowLine, getLine, BETA_MAILTO } = await import('../app/lib/store')
    const soon = { state: 'soon' }
    expect(iosCall()).toEqual(soon)
    expect(iosCall('')).toEqual(soon)
    for (const bad of ['http://testflight.apple.com/join/E3jkHER4', 'https://testflight.apple.com/join/', 'https://testflight.apple.com/join/E3jk-HER4',
      'https://testflight.apple.com/join/E3jkHER4/x', 'https://testflight.apple.com/join/E3jkHER4?x=1', 'https://example.com/testflight.apple.com/join/E3jkHER4',
      'https://apps.apple.com/app/id1', 'https://testflight.apple.com.example.com/join/E3jkHER4', 'javascript:alert(1)']) {
      expect(iosCall(bad), bad).toEqual(soon)
    }
    expect(iosCall(TF_URL)).toEqual({ state: 'beta', href: TF_URL })
    expect(iosCall(` ${TF_URL}\n`)).toEqual({ state: 'beta', href: TF_URL })

    const invite = androidCall('')
    const beta = androidCall('', BETA_URL)
    const store = androidCall(STORE_URL)
    expect(invite).toEqual({ state: 'invite', href: BETA_MAILTO })
    const ios = iosCall(TF_URL)
    // with no TestFlight link, the lines are as they were
    expect(eyebrowLine(invite, soon)).toBe('A phone app and a map, in beta testing on Android')
    expect(eyebrowLine(beta, soon)).toBe('A phone app and a map, in beta testing on Android')
    expect(eyebrowLine(store, soon)).toBe('A phone app and a map')
    expect(getLine(invite, soon)).toBe('The Android app is in beta testing on Google Play, and you can help test it. The iPhone app will follow.')
    expect(getLine(beta, soon)).toBe('The Android app is in beta testing on Google Play, and you can help test it. The iPhone app will follow.')
    expect(getLine(store, soon)).toBe('The Android app is on Google Play. The iPhone app will follow.')
    // with it, the iPhone and iPad app is in beta testing on TestFlight, whatever the Android call's state
    expect(eyebrowLine(invite, ios)).toBe('A phone app and a map, in beta testing on Android, iPhone and iPad')
    expect(eyebrowLine(beta, ios)).toBe('A phone app and a map, in beta testing on Android, iPhone and iPad')
    expect(eyebrowLine(store, ios)).toBe('A phone app and a map, in beta testing on iPhone and iPad')
    const both = 'The Android app is in beta testing on Google Play, and the iPhone and iPad app on TestFlight. You can help test them.'
    expect(getLine(invite, ios)).toBe(both)
    expect(getLine(beta, ios)).toBe(both)
    expect(getLine(store, ios)).toBe('The Android app is on Google Play. The iPhone and iPad app is in beta testing on TestFlight, and you can help test it.')
  })

  test('AS-01 the iPhone call is the App Store link only for an App Store address of an app, it wins over the TestFlight link, and the lines say what is true in every pair of states [REQ-19][REQ-20]', async () => {
    const { androidCall, iosCall, eyebrowLine, getLine } = await import('../app/lib/store')
    const soon = { state: 'soon' }
    const tf = { state: 'beta', href: TF_URL }
    // accepted: https://apps.apple.com/, an optional country code, app/, an optional name, and id with digits
    for (const good of [AS_URL, 'https://apps.apple.com/app/id6740000001', 'https://apps.apple.com/us/app/id6740000001',
      'https://apps.apple.com/app/interesting-rocks/id6740000001']) {
      expect(iosCall('', good), good).toEqual({ state: 'link', href: good })
      expect(iosCall(TF_URL, good), good).toEqual({ state: 'link', href: good })
    }
    expect(iosCall('', ` ${AS_URL}\n`)).toEqual({ state: 'link', href: AS_URL })
    // refused: anything else, so the TestFlight link (or "to follow") stands
    for (const bad of ['http://apps.apple.com/gb/app/interesting-rocks/id6740000001', 'https://apps.apple.com/gb/app/interesting-rocks/id',
      'https://apps.apple.com/gb/app/interesting-rocks/6740000001', 'https://apps.apple.com/gb/app/interesting-rocks/id6740000001?mt=8',
      'https://apps.apple.com/gb/app/interesting-rocks/id6740000001/', 'https://apps.apple.com/gb/app/interesting-rocks/id6740000001#x',
      'https://apps.apple.com/gbr/app/interesting-rocks/id6740000001', 'https://apps.apple.com/GB/app/interesting-rocks/id6740000001',
      'https://apps.apple.com/gb/developer/someone/id6740000001', 'https://apps.apple.com/gb/app/a/b/id6740000001',
      'https://apps.apple.com.example.com/gb/app/id6740000001', 'https://example.com/apps.apple.com/gb/app/id6740000001',
      'https://itunes.apple.com/gb/app/interesting-rocks/id6740000001', `${AS_URL} ${AS_URL}`, `${AS_URL}${AS_URL}`,
      'https://apps.apple.com/gb/app/interesting rocks/id6740000001', 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks',
      TF_URL, 'javascript:alert(1)', '']) {
      expect(iosCall('', bad), bad).toEqual(soon)
      expect(iosCall(TF_URL, bad), bad).toEqual(tf)
    }

    const invite = androidCall('')
    const beta = androidCall('', BETA_URL)
    const store = androidCall(STORE_URL)
    const app = iosCall('', AS_URL)
    // the iPhone and iPad app on the App Store is in beta testing nowhere
    expect(eyebrowLine(invite, app)).toBe('A phone app and a map, in beta testing on Android')
    expect(eyebrowLine(beta, app)).toBe('A phone app and a map, in beta testing on Android')
    expect(eyebrowLine(store, app)).toBe('A phone app and a map')
    const androidBeta = 'The Android app is in beta testing on Google Play, and you can help test it. The iPhone and iPad app is on the App Store.'
    expect(getLine(invite, app)).toBe(androidBeta)
    expect(getLine(beta, app)).toBe(androidBeta)
    expect(getLine(store, app)).toBe('The Android app is on Google Play, and the iPhone and iPad app on the App Store.')
    for (const a of [invite, beta, store]) expect(getLine(a, app)).not.toMatch(/follow|TestFlight/)
  })

  test('TF-02 with no TestFlight link the iPhone call is not a link and says to follow, and nothing speaks of TestFlight [REQ-19]', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('call-iphone')).toHaveCount(2)
    for (const c of await page.getByTestId('call-iphone').all()) {
      await expect(c).toHaveText(/iPhone\s*iPhone app to follow/)
      await expect(c).not.toHaveJSProperty('tagName', 'A')
    }
    await expect(page.getByTestId('calls-note-iphone')).toHaveCount(0)
    await expect(page.getByTestId('buzz-iphone')).toHaveCount(0)
    await expect(page.locator('#section-coming')).toContainText('An iPhone app. Until it is made, this site and the Android app are the only ways in.')
    expect(await page.locator('body').innerText()).not.toMatch(/TestFlight|iPad/)
    await page.goto('/map/')
    await expect(page.getByTestId('bar-iphone')).toHaveText('iPhone app to follow')
    await expect(page.getByTestId('bar-iphone')).not.toHaveJSProperty('tagName', 'A')
  })
})
