// The calls to install. The Android app is in private testing, so until a Google Play address is set the call says
// "coming soon" and is not a link. The iPhone app does not exist yet, so its call is never a link.
const PLAY = /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[A-Za-z0-9_.]+(&[A-Za-z0-9_.=%-]+)*$/

export type AndroidCall = { state: 'soon' } | { state: 'link'; href: string }

export function androidCall(url: string): AndroidCall {
  return PLAY.test(url.trim()) ? { state: 'link', href: url.trim() } : { state: 'soon' }
}
