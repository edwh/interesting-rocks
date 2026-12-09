// The calls to install. The Android app is in beta testing on Google Play, by invitation, so the Android call has three
// states, chosen by two configuration values (site/README.md, "The Android call"):
//   invite: neither value set (today). The call asks to join the beta: an email to us with the Google account address
//           the tester's Android phone uses; we add it to the testers and send the link.
//   beta:   androidBetaUrl is a Google Play address (a public join link for open or closed testing). The call joins there.
//   link:   androidStoreUrl is the app's Google Play store listing. The call is the store link. It wins over the beta link.
// The iPhone app does not exist yet, so its call is never a link.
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
