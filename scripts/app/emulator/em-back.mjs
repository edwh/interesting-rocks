#!/usr/bin/env node
// EM-BACK-01: the Android back button closes the top layer first and only then leaves the app.
// A layer is opened with the debug command open-layer; the app reports its layer depth with beacon-state.
//
//   node scripts/app/emulator/em-back.mjs        prints PASSED or FAILED
import { answerAdConsent } from './lib/adconsent.mjs'
import { adb, appState, forceStop, launch, resumed, scenario, sendLink, until, waitBeacon, waitReady } from './lib/emu.mjs'

const back = () => adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
const depth = async () => (await appState()).layerDepth

await scenario('EM-BACK-01', 'the back button closes a layer before it leaves the app [REQ-03]', async (note) => {
  forceStop()
  const { since } = launch()
  await waitReady(since)

  // A first start has the Welcome sheet open; whatever is open, the rule is the same. As the sheet closes, the offer of
  // nearby alerts takes its place at the same depth (decision I-27), so the first Back waits for the app's beacon saying
  // how the offer was decided; after that nothing opens by itself.
  let d0 = await depth()
  note(`layers open at the start: ${d0}`)
  if (d0 > 0) {
    back()
    const offer = await waitBeacon('alerts-offer', { since, timeoutMs: 20_000 })
    if (!resumed()) throw new Error('the back button left the app while a layer was still open')
    d0 = await depth()
    note(`first back press: the offer of alerts was decided (${offer.decision}); layers open now: ${d0}`)
  }
  while (d0 > 0) {
    back()
    const want = d0 - 1
    await until(`the layer depth to fall to ${want}`, async () => (await depth()) === want, { timeoutMs: 20_000, everyMs: 300 })
    if (!resumed()) throw new Error('the back button left the app while a layer was still open')
    d0 = want
  }
  // With nothing open the map's advertisement slot is on the screen, and in the UK Google's consent form comes over the
  // map until it is answered; it would take the Back presses below (lib/adconsent.mjs).
  const consent = await answerAdConsent(since)
  note(consent.shown ? `Google's consent form came over the map and was answered "Consent" (the kit then said ${consent.status})` : `no consent form was due (the kit said ${consent.status})`)

  sendLink('interestingrocks://debug/open-layer?kind=menu')
  await until('the menu layer to open', async () => (await depth()) === 1, { timeoutMs: 20_000, everyMs: 300 })
  note('the menu layer is open (depth 1)')

  back()
  await until('the menu layer to close', async () => (await depth()) === 0, { timeoutMs: 20_000, everyMs: 300 })
  if (!resumed()) throw new Error('the first back press left the app instead of closing the layer')
  note('first back press: the layer closed and the app is still in front')

  back()
  await until('the app to leave the screen', () => !resumed(), { timeoutMs: 20_000, everyMs: 400 })
  note('second back press, nothing open: the app left the screen')
})
