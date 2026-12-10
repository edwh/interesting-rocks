#!/usr/bin/env node
// EM-ADS-01: Google's adverts on the debug build, as a person in the UK meets them (decision I-38, docs/app/ads-release.md
// step 12). The debug build carries Google's kit under Google's published sample application id and asks only for
// Google's test banner unit (scripts/app/ad-ids.mjs), so only test adverts can come. A fresh start: the Welcome sheet and
// the offer of alerts first; then Google's consent form over the map, answered "Consent" (lib/adconsent.mjs); then the
// test banner in the slot at the bottom of the map; the menu hides it; back on the map it returns. Nothing on the banner
// is ever tapped, and the kit must report no click. What the app asked of the kit is read from the log of its calls
// to the plugin (`pluginId: AdMob, methodName: ...`); the screen is kept as screenshots.
//
//   node scripts/app/emulator/em-ads.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { SAMPLE_BANNER_ID } from '../ad-ids.mjs'
import { answerAdConsent } from './lib/adconsent.mjs'
import { OUT, adb, appState, deviceNowMs, forceStop, launch, pmClear, resumed, scenario, sendLink, settledScreenshot, until, waitReady } from './lib/emu.mjs'
import { closeFirstStart, collapseShade, stopOtherBuilds } from './lib/alerts.mjs'

/** The calls the page made to the advertising plugin since `since` (device epoch ms), and the kit's banner events. */
function adLog(since) {
  const text = adb(['logcat', '-d', '-v', 'epoch', '-s', 'Capacitor/Plugin:V', 'Capacitor/AdMob:V', 'Capacitor:V'], { allowFail: true, timeout: 60_000 })
  const calls = []
  const events = []
  for (const line of text.split('\n')) {
    const at = Number(line.trim().split(/\s+/)[0]) * 1000
    if (!Number.isFinite(at) || at < since) continue
    const c = /To native \(Capacitor plugin\): callbackId: \d+, pluginId: AdMob, methodName: (\w+)/.exec(line)
    if (c) calls.push({ at, method: c[1] })
    const d = /callback: \d+, pluginId: AdMob, methodName: showBanner, methodData: (\{.*\})/.exec(line)
    if (d) calls.push({ at, method: 'showBanner-data', data: d[1] })
    const e = /Notifying listeners for event (\w+)/.exec(line)
    if (e) events.push({ at, event: e[1] })
  }
  return { calls, events }
}
const depth = async () => (await appState()).layerDepth

await scenario('EM-ADS-01', 'on the debug build in the UK: after the Welcome sheet and the offer, Google\'s consent form; after Consent, Google\'s test banner in the slot on the map; the menu hides it and it returns on the map; nothing on it is tapped [REQ-18]', async (note) => {
  collapseShade()
  stopOtherBuilds()
  forceStop()
  pmClear()
  const { since } = launch()
  await waitReady(since)
  const offer = await closeFirstStart(since)
  note(`the Welcome sheet closed and the offer of alerts was answered Not now (${offer})`)
  const before = adLog(since)
  if (before.calls.some((c) => c.method === 'requestConsentInfo' && c.at < since)) throw new Error('the consent kit was asked before the start')

  const consent = await answerAdConsent(since)
  if (!consent.shown) throw new Error(`Google's consent form did not come (the kit said ${consent.status}); on this emulator in the UK it is required`)
  if (consent.status !== 'OBTAINED') throw new Error(`after Consent the kit said ${consent.status}`)
  note('Google\'s consent form came over the map after the Welcome sheet and the offer; answered "Consent"; the kit said OBTAINED')

  const loaded = await until('the test banner to load', () => {
    const l = adLog(since)
    const shown = l.calls.find((c) => c.method === 'showBanner-data')
    const ok = l.events.find((e) => e.event === 'bannerAdLoaded')
    return shown && ok ? { shown, ok, calls: l.calls } : null
  }, { timeoutMs: 90_000, everyMs: 1500 })
  if (!loaded.shown.data.includes(SAMPLE_BANNER_ID.replace('/', '\\/')) && !loaded.shown.data.includes(SAMPLE_BANNER_ID)) throw new Error(`the banner asked for is not Google's test unit: ${loaded.shown.data}`)
  const order = loaded.calls.map((c) => c.method).filter((m) => m !== 'showBanner-data' && m !== 'addListener')
  note(`calls to the kit in order: ${order.join(' > ')}; the banner asked for is Google's test unit, and it loaded`)
  if (order.indexOf('initialize') < order.indexOf('showConsentForm')) throw new Error('the kit was started before the form was answered')
  note(`screenshot: ${await settledScreenshot(join(OUT, 'ads-map-banner.png'))}`)

  // The menu covers the slot: the banner is hidden (kept), then shown again on the map.
  const menuSince = sendLink('interestingrocks://debug/open-layer?kind=menu')
  await until('the menu layer to open', async () => (await depth()) === 1, { timeoutMs: 20_000, everyMs: 300 })
  await until('the banner to be hidden under the menu', () => adLog(menuSince).calls.some((c) => c.method === 'hideBanner' || c.method === 'removeBanner'), { timeoutMs: 20_000, everyMs: 1000 })
  note(`the menu opened and the page hid the banner; screenshot: ${await settledScreenshot(join(OUT, 'ads-menu.png'))}`)
  const backSince = deviceNowMs()
  adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
  await until('the menu to close', async () => (await depth()) === 0, { timeoutMs: 20_000, everyMs: 300 })
  if (!resumed()) throw new Error('Back left the app instead of closing the menu')
  await until('the banner to come back on the map', () => adLog(backSince).calls.some((c) => c.method === 'resumeBanner' || c.method === 'showBanner'), { timeoutMs: 30_000, everyMs: 1000 })
  note(`back on the map the page put the banner back; screenshot: ${await settledScreenshot(join(OUT, 'ads-map-again.png'))}`)

  const clicks = adLog(since).events.filter((e) => /Clicked|Click/i.test(e.event))
  if (clicks.length) throw new Error(`the kit reported a click: ${JSON.stringify(clicks)}`)
  note('nothing on the banner was tapped and the kit reported no click')
})
