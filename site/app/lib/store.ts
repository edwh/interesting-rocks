// The calls to install. The Android app is in beta testing on Google Play, by invitation, so the Android call has three
// states, chosen by two configuration values (site/README.md, "The Android call"):
//   invite: neither value set (today). The call asks to join the beta: an email to us with the Google account address
//           the tester's Android phone uses; we add it to the testers and send the link.
//   beta:   androidBetaUrl is a Google Play address (a public join link for open or closed testing). The call joins there.
//   link:   androidStoreUrl is the app's Google Play store listing. The call is the store link. It wins over the beta link.
// The iPhone call has three states, chosen by two values, independent of the Android call (site/README.md, "The iPhone
// call"):
//   soon:   neither value is a valid address. The call says "iPhone app to follow" and is not a link.
//   beta:   iosBetaUrl is a TestFlight public join link. The call joins the iPhone and iPad beta there.
//   link:   iosStoreUrl is the app's App Store address. The call is the store link. It wins over the TestFlight link.
const PLAY = /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[A-Za-z0-9_.]+(&[A-Za-z0-9_.=%-]+)*$/
const PLAY_ANY = /^https:\/\/play\.google\.com\/[A-Za-z0-9_.\/?=&%-]+$/

export const BETA_EMAIL = 'hello@interesting-rocks.org'
export const BETA_SUBJECT = 'Please add me to the Interesting Rocks Android beta'
export const BETA_BODY = 'The Google account address my Android phone uses is: '
export const BETA_MAILTO = `mailto:${BETA_EMAIL}?subject=${encodeURIComponent(BETA_SUBJECT)}&body=${encodeURIComponent(BETA_BODY)}`

export type AndroidCall = { state: 'invite'; href: string } | { state: 'beta'; href: string } | { state: 'link'; href: string }

export function androidCall(storeUrl: string, betaUrl = ''): AndroidCall {
  const store = storeUrl.trim()
  if (PLAY.test(store)) return { state: 'link', href: store }
  const beta = betaUrl.trim()
  if (PLAY_ANY.test(beta)) return { state: 'beta', href: beta }
  return { state: 'invite', href: BETA_MAILTO }
}

/** The Android call from the site's runtime configuration. */
export function androidCallFrom(pub: Record<string, unknown>): AndroidCall {
  return androidCall(String(pub.androidStoreUrl ?? ''), String(pub.androidBetaUrl ?? ''))
}

const TESTFLIGHT = /^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]+$/
// An App Store address of an app: an optional country code, app/, an optional name, and id with digits; nothing else.
// scripts/site/build-site.sh holds the same rule for scripts/site/ios-store-url.txt.
const APP_STORE = /^https:\/\/apps\.apple\.com\/([a-z]{2}\/)?app\/([A-Za-z0-9._%-]+\/)?id[0-9]+$/

export type IosCall = { state: 'soon' } | { state: 'beta'; href: string } | { state: 'link'; href: string }

export function iosCall(betaUrl = '', storeUrl = ''): IosCall {
  const store = storeUrl.trim()
  if (APP_STORE.test(store)) return { state: 'link', href: store }
  const beta = betaUrl.trim()
  return TESTFLIGHT.test(beta) ? { state: 'beta', href: beta } : { state: 'soon' }
}

/** The iPhone call from the site's runtime configuration. */
export function iosCallFrom(pub: Record<string, unknown>): IosCall {
  return iosCall(String(pub.iosBetaUrl ?? ''), String(pub.iosStoreUrl ?? ''))
}

/** The hero's line over the name: where the app is in beta testing, if anywhere. */
export function eyebrowLine(android: { state: string }, ios: { state: string }): string {
  const where = [android.state !== 'link' ? 'Android' : '', ios.state === 'beta' ? 'iPhone and iPad' : ''].filter(Boolean)
  return where.length ? `A phone app and a map, in beta testing on ${where.join(', ')}` : 'A phone app and a map'
}

/** The closing section's line: where each app is. */
export function getLine(android: { state: string }, ios: { state: string }): string {
  const store = android.state === 'link'
  if (ios.state === 'link') {
    return store
      ? 'The Android app is on Google Play, and the iPhone and iPad app on the App Store.'
      : 'The Android app is in beta testing on Google Play, and you can help test it. The iPhone and iPad app is on the App Store.'
  }
  if (ios.state !== 'beta') {
    return store
      ? 'The Android app is on Google Play. The iPhone app will follow.'
      : 'The Android app is in beta testing on Google Play, and you can help test it. The iPhone app will follow.'
  }
  return store
    ? 'The Android app is on Google Play. The iPhone and iPad app is in beta testing on TestFlight, and you can help test it.'
    : 'The Android app is in beta testing on Google Play, and the iPhone and iPad app on TestFlight. You can help test them.'
}
